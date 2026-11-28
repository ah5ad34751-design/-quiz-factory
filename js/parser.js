/**
 * محلل الأسئلة الذكي (يعمل بدون أي مفتاح AI)
 * يستقبل نصاً حرّاً يحتوي أسئلة وخيارات وإجابات صحيحة ويحوّله إلى كائنات أسئلة اختيار من متعدد.
 *
 * الصيغ المدعومة (أمثلة):
 *
 * س1: ما هي عاصمة المملكة العربية السعودية؟
 * أ) جدة
 * ب) الرياض
 * ج) مكة
 * د) الدمام
 * الجواب: ب
 *
 * كما يدعم:
 *   1) نص السؤال        أو   1. نص السؤال       أو  السؤال 1: ...
 *   أ) ب) ج) د)  أو  a) b) c) d)  أو  A. B. C. D.  أو  1) 2) 3) 4)
 *   الجواب: ب     أو   الإجابة: 2     أو   Answer: c     أو   الصحيح: ج
 *   أو وسم الخيار الصحيح بنجمة مثل: *ب) الرياض   أو   ب*) الرياض
 */

const ARABIC_LETTERS = { "أ": 0, "ا": 0, "a": 0, "ب": 1, "b": 1, "ج": 2, "c": 2, "د": 3, "d": 3, "ه": 4, "e": 4, "و": 5, "f": 5 };
const OPTION_LETTERS = ["أ", "ب", "ج", "د", "هـ", "و"];

function normalizeLine(line) {
  return line.replace(/\u00A0/g, " ").trim();
}

function stripDiacritics(s) {
  return s.replace(/[\u064B-\u065F\u0670]/g, "");
}

function letterToIndex(token) {
  const t = stripDiacritics(token.trim().toLowerCase());
  if (/^[0-9]+$/.test(t)) return parseInt(t, 10) - 1;
  if (Object.prototype.hasOwnProperty.call(ARABIC_LETTERS, t)) return ARABIC_LETTERS[t];
  return -1;
}

// هل يبدأ السطر ببداية سؤال جديد؟ يعيد نص السؤال أو null
function matchQuestionStart(line) {
  const patterns = [
    /^(?:ال)?سؤال\s*\d+\s*[:：.)-]\s*(.+)$/i,
    /^س\s*\d+\s*[:：.)-]\s*(.+)$/i,
    /^q(?:uestion)?\s*\d+\s*[:：.)-]\s*(.+)$/i,
    /^(\d+)\s*[).\-]\s+(.+)$/,
  ];
  for (const re of patterns) {
    const m = line.match(re);
    if (m) return m[m.length - 1].trim();
  }
  return null;
}

// هل يبدأ السطر بخيار؟ يعيد {index, text, marked} أو null
function matchOption(line) {
  let marked = false;
  let s = line;
  if (/^[*✓✔]/.test(s)) { marked = true; s = s.slice(1).trim(); }
  const m = s.match(/^[\[(]?([أ-يa-eA-E1-6ه])[\])]\s*[).\-–:：]?\s*(.+)$/) ||
            s.match(/^([أ-يa-eA-E1-6ه])\s*[).\-–:：]\s*(.+)$/);
  if (m) {
    const idx = letterToIndex(m[1]);
    if (idx >= 0) {
      let text = m[2].trim();
      if (/[*✓✔]\s*$/.test(text)) { marked = true; text = text.replace(/[*✓✔]\s*$/, "").trim(); }
      if (/^\*/.test(text)) { marked = true; text = text.replace(/^\*/, "").trim(); }
      if (/\*$/.test(text)) { marked = true; text = text.replace(/\*$/, "").trim(); }
      return { index: idx, text: text, marked: marked };
    }
  }
  return null;
}

// هل هذا السطر يحمل الإجابة الصحيحة؟ يعيد فهرس الخيار أو -1
function matchAnswerLine(line) {
  const s = stripDiacritics(line);
  const patterns = [
    /^(?:ال)?جواب(?:\s*(?:الصحيح|الصحيحة))?(?:\s*هو)?\s*[:：]?\s*(.+)$/i,
    /^الإجابة(?:\s*(?:الصحيحة|الصحيح))?(?:\s*هي)?\s*[:：]?\s*(.+)$/i,
    /^الاجابة(?:\s*(?:الصحيحة|الصحيح))?(?:\s*هي)?\s*[:：]?\s*(.+)$/i,
    /^الصحيح\s*[:：]?\s*(.+)$/i,
    /^الاجابه\s*[:：]?\s*(.+)$/i,
    /^(?:correct\s*)?answer\s*(?:is)?\s*[:：]?\s*(.+)$/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) return parseAnswerToken(m[1]);
  }
  return -1;
}

function parseAnswerToken(token) {
  if (!token) return -1;
  const t = token.trim();
  if (/^[0-9]+$/.test(t)) return parseInt(t, 10) - 1;
  const first = stripDiacritics(t)[0] ? stripDiacritics(t)[0].toLowerCase() : "";
  return letterToIndex(first);
}

/**
 * الدالة الرئيسية: تحويل نص حر إلى أسئلة
 * @param {string} raw
 * @returns {{questions: Array<{text:string, options:string[], correct_index:number}>, warnings: string[]}}
 */
function parseQuestions(raw) {
  const lines = raw.split(/\r?\n/);
  const questions = [];
  const warnings = [];

  let current = null; // {text, options: Map<index,string>, correct: -1}

  function flush() {
    if (!current) return;
    if (!current.text) { current = null; return; }
    const indexes = [...current.options.keys()].sort((a, b) => a - b);
    if (indexes.length >= 2) {
      const options = [];
      indexes.forEach((i) => { options[i] = current.options.get(i); });
      for (let i = 0; i < indexes.length; i++) {
        if (options[i] === undefined || options[i] === "") options[i] = "—";
      }
      let correct = current.correct;
      if (correct < 0) {
        correct = 0;
        warnings.push(`السؤال «${current.text.slice(0, 40)}…» لم يُحدَّد فيه الجواب، فاعتُمد الخيار الأول افتراضياً — عدّله يدوياً.`);
      }
      if (correct >= options.length) {
        warnings.push(`السؤال «${current.text.slice(0, 40)}…» رقم الجواب (${correct + 1}) أكبر من عدد الخيارات — عدّله يدوياً.`);
        correct = 0;
      }
      questions.push({ text: current.text, options: options, correct_index: correct });
    } else if (/[?؟]\s*$/.test(current.text) || indexes.length === 1) {
      warnings.push(`تم تجاهل سؤالاً بلا خيارات كافية: «${current.text.slice(0, 40)}…»`);
    }
    current = null;
  }

  for (const rawLine of lines) {
    let line = normalizeLine(rawLine);
    if (!line) continue;

    // وسم الإجابة الصحيحة في نهاية السطر مثل: (صحيح) أو (الإجابة الصحيحة)
    let lineMarked = false;
    const marker = line.match(/\(\s*(?:صحيح|صحيحة|صح|الجواب الصحيح|الإجابة الصحيحة|الجواب الصحيحة|✓|✔)\s*\)\s*$/);
    if (marker) {
      lineMarked = true;
      line = line.replace(/\(\s*(?:صحيح|صحيحة|صح|الجواب الصحيح|الإجابة الصحيحة|الجواب الصحيحة|✓|✔)\s*\)\s*$/, "").trim();
    }

    // إزالة رموز التعداد في بداية السطر مثل: - أو • أو ▪
    line = line.replace(/^[-•–▪◦·*]\s+/, "");
    if (!line) continue;

    const ans = matchAnswerLine(line);
    if (ans >= 0 && current) {
      if (current.correct < 0) current.correct = ans;
      continue;
    }

    if (current) {
      const opt = matchOption(line);
      const looksLikeQuestion = /[?؟:：]\s*$/.test(line);
      if (opt && !looksLikeQuestion) {
        current.options.set(opt.index, opt.text);
        if (opt.marked || lineMarked) current.correct = opt.index;
        continue;
      }
      const qStart = matchQuestionStart(line);
      if (qStart !== null) {
        flush();
        current = { text: qStart, options: new Map(), correct: -1 };
        continue;
      }
      if (looksLikeQuestion || current.options.size >= 2) {
        flush();
        current = { text: line, options: new Map(), correct: -1 };
        continue;
      }
      current.text += "\n" + line;
    } else {
      current = { text: line, options: new Map(), correct: -1 };
    }
  }
  flush();

  return { questions: questions, warnings: warnings };
}

/**
 * تنسيق الأسئلة كنص منظم
 */
function questionsToText(questions) {
  return questions.map((q, i) => {
    const opts = q.options.map((o, j) => `${OPTION_LETTERS[j]}) ${o}`).join("\n");
    return `س${i + 1}: ${q.text}\n${opts}\nالجواب: ${OPTION_LETTERS[q.correct_index] || q.correct_index}`;
  }).join("\n\n");
}
