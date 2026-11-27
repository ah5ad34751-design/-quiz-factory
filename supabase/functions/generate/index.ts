// Edge Function: توليد أسئلة اختيار من متعدد بواسطة الذكاء الاصطناعي
// المفتاح السري MISTRAL_API_KEY يُخزَّن في إعدادات Supabase فقط (وليس في المستودع)
// النشر: supabase functions deploy generate  (أو من لوحة Supabase > Edge Functions)

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "طريقة غير مدعومة" }, 405);

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "غير مصرح" }, 401);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return json({ error: "غير مصرح — سجّل الدخول أولاً" }, 401);

    const apiKey = Deno.env.get("MISTRAL_API_KEY");
    if (!apiKey) {
      return json({ error: "مفتاح MISTRAL_API_KEY غير مضبوط في إعدادات الدالة" }, 500);
    }

    const { text, count } = await req.json();
    const n = Math.min(Math.max(parseInt(count, 10) || 10, 1), 30);
    if (!text || String(text).trim().length < 20) {
      return json({ error: "النص المرسل قصير جداً" }, 400);
    }

    const prompt = `أنت خبير في بناء الاختبارات التعليمية باللغة العربية.
بناءً على النص الدراسي التالي، أنشئ ${n} أسئلة اختيار من متعدد باللغة العربية.
لكل سؤال: نص السؤال، أربعة خيارات (أ ب ج د) منطقية ومتقاربة في الطول، وفهرس الإجابة الصحيحة (0 للأول حتى 3 للرابع).
وزّع الإجابات الصحيحة على الخيارات بشكل متوازن ولا تجعلها كلها في الخيار الأول.
اعتمد فقط على المعلومات الموجودة في النص.

أعد النتيجة بصيغة JSON فقط (بدون أي شرح) بالشكل:
{"questions":[{"text":"...","options":["...","...","...","..."],"correct_index":0}]}

النص الدراسي:
${String(text).slice(0, 12000)}`;

    const resp = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "mistral-small-latest",
        temperature: 0.3,
        messages: [
          { role: "system", content: "أنت مساعد ينتج JSON صالحاً فقط دون أي نص إضافي." },
          { role: "user", content: prompt },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      console.error("Mistral API error", resp.status, errText.slice(0, 300));
      return json({ error: `تعذر الاتصال بمزوّد الذكاء الاصطناعي (${resp.status})` }, 502);
    }

    const completion = await resp.json();
    let content: string = completion?.choices?.[0]?.message?.content ?? "";
    content = content.replace(/```json/gi, "").replace(/```/g, "").trim();
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) return json({ error: "رد غير مفهوم من الذكاء الاصطناعي" }, 502);

    const parsed = JSON.parse(match[0]);
    const questions = (parsed.questions ?? [])
      .filter((q: any) => q && typeof q.text === "string" && Array.isArray(q.options) && q.options.length >= 2)
      .map((q: any) => ({
        text: String(q.text),
        options: q.options.slice(0, 6).map((o: any) => String(o)),
        correct_index: Math.min(Math.max(parseInt(q.correct_index, 10) || 0, 0), q.options.length - 1),
      }));

    return json({ questions });
  } catch (e) {
    console.error(e);
    return json({ error: "خطأ غير متوقع في الخادم" }, 500);
  }
});
