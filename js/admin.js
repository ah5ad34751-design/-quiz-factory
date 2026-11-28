/* لوحة تحكم المعلم */

let sb = null;
let configMissing = false;
try {
  const cfgOk = typeof SUPABASE_URL === "string" && SUPABASE_URL.startsWith("https://")
    && !SUPABASE_URL.includes("PASTE_")
    && typeof SUPABASE_ANON_KEY === "string" && SUPABASE_ANON_KEY.length > 20;
  if (cfgOk) sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
} catch (e) { }
configMissing = !sb;

const $ = (id) => document.getElementById(id);
const screens = ["screen-auth", "screen-dashboard", "screen-editor", "screen-results"];
let authMode = "login";
let exams = [];
let editingId = null;
let editQuestions = [];
let currentResultsExam = null;
let attemptsCache = [];

function showScreen(name) {
  screens.forEach((s) => $(s).classList.toggle("active", s === name));
  window.scrollTo(0, 0);
}

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}

function showAlert(boxId, message, type) {
  $(boxId).innerHTML = `<div class="alert alert-${type}">${escapeHtml(message)}</div>`;
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function genCode() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  let c = "";
  for (let i = 0; i < 8; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

// ===== المصادقة =====
$("tab-login").addEventListener("click", () => setAuthMode("login"));
$("tab-signup").addEventListener("click", () => setAuthMode("signup"));

function setAuthMode(mode) {
  authMode = mode;
  $("tab-login").classList.toggle("active", mode === "login");
  $("tab-signup").classList.toggle("active", mode === "signup");
  $("btn-auth").textContent = mode === "login" ? "دخول" : "إنشاء الحساب";
  $("auth-alert").innerHTML = "";
}

$("btn-auth").addEventListener("click", async () => {
  if (configMissing) {
    showAlert("auth-alert", "⚠️ الموقع غير مربوط بقاعدة البيانات: أكمل تعبئة الملف js/config.js برابط المشروع ومفتاح anon ثم حدّث الصفحة.", "error");
    return;
  }
  const email = $("auth-email").value.trim();
  const password = $("auth-password").value;
  if (!email || password.length < 8) { showAlert("auth-alert", "أدخل بريداً صحيحاً وكلمة مرور من 8 أحرف على الأقل.", "error"); return; }
  $("btn-auth").disabled = true;
  $("btn-auth").textContent = "جارٍ المعالجة…";
  const { error } = authMode === "login"
    ? await sb.auth.signInWithPassword({ email, password })
    : await sb.auth.signUp({ email, password });
  $("btn-auth").disabled = false;
  $("btn-auth").textContent = authMode === "login" ? "دخول" : "إنشاء الحساب";
  if (error) {
    const em = error.message || "";
    if (em.includes("Invalid login")) {
      showAlert("auth-alert", "بيانات الدخول غير صحيحة. تأكد من البريد وكلمة المرور، وإن كنت لم تنشئ الحساب بعد فاستخدم تبويب «إنشاء حساب (أول مرة)».", "error");
    } else if (em.includes("not confirmed") || em.includes("not_confirmed") || em.includes("not verified")) {
      showAlert("auth-alert", "📮 بريدك غير مؤكد بعد: افتح بريدك الإلكتروني وابحث عن رسالة من Supabase واضغط رابط Confirm (تحقق من البريد المزعج أيضاً). إن لم تصلك رسالة، أخبر المطور لتعطيل تأكيد البريد.", "error");
    } else if (em.includes("already registered")) {
      showAlert("auth-alert", "هذا البريد مسجل مسبقاً — استخدم تبويب «تسجيل الدخول».", "error");
    } else if (em.includes("Password should be")) {
      showAlert("auth-alert", "كلمة المرور قصيرة جداً — يجب 8 أحرف على الأقل.", "error");
    } else {
      showAlert("auth-alert", em, "error");
    }
    return;
  }
  if (authMode === "signup") {
    showAlert("auth-alert", "✅ تم إنشاء الحساب. إذا طلب النظام تأكيد البريد، افتح بريدك الإلكتروني واضغط رابط التأكيد، ثم سجّل الدخول.", "success");
    setAuthMode("login");
    return;
  }
  goDashboard();
});

$("btn-logout").addEventListener("click", async () => {
  await sb.auth.signOut();
  showScreen("screen-auth");
});

if (sb) {
  sb.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") showScreen("screen-auth");
  });
}

// ===== قائمة الاختبارات =====
async function goDashboard() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { showScreen("screen-auth"); return; }
  showScreen("screen-dashboard");
  const { data, error } = await sb.from("exams").select("*").order("created_at", { ascending: false });
  if (error) { alert("تعذر تحميل الاختبارات: " + error.message); return; }
  exams = data || [];
  renderExamsList();
}

async function renderExamsList() {
  const box = $("exams-list");
  if (!exams.length) {
    box.innerHTML = `<div class="alert alert-info" style="margin-top:14px;">لا توجد اختبارات بعد. اضغط «＋ اختبار جديد» لإنشاء أول اختبار.</div>`;
    return;
  }
  const { data: counts } = await sb.from("attempts").select("exam_id").not("submitted_at", "is", null);
  const countMap = {};
  (counts || []).forEach((a) => { countMap[a.exam_id] = (countMap[a.exam_id] || 0) + 1; });

  box.innerHTML = "";
  exams.forEach((exam) => {
    const n = countMap[exam.id] || 0;
    const statusBadge = !exam.is_published
      ? `<span class="badge badge-gray">مسودة</span>`
      : (exam.is_open ? `<span class="badge badge-green">منشور ومفتوح</span>` : `<span class="badge badge-red">موقوف</span>`);
    const item = document.createElement("div");
    item.className = "exam-item";
    item.innerHTML = `
      <div>
        <div class="exam-title">${escapeHtml(exam.title)} ${statusBadge}</div>
        <div class="exam-meta">${exam.class_name ? escapeHtml(exam.class_name) + " • " : ""}⏱️ ${exam.duration_minutes} دقيقة • 🧑‍🎓 أدّوه ${n} طالب</div>
        <div class="exam-meta" style="direction:ltr; text-align:left;">🔗 ${escapeHtml(examLink(exam.code))}</div>
      </div>
      <div class="exam-actions">
        <button class="btn btn-primary btn-sm" data-act="results">📊 النتائج</button>
        <button class="btn btn-ghost btn-sm" data-act="edit">✏️ تعديل</button>
        <button class="btn btn-outline btn-sm" data-act="toggle">${exam.is_published && exam.is_open ? "⏸️ إيقاف" : "▶️ نشر"}</button>
        <button class="btn btn-danger btn-sm" data-act="delete">🗑️</button>
      </div>`;
    item.querySelector('[data-act="results"]').addEventListener("click", () => showResults(exam));
    item.querySelector('[data-act="edit"]').addEventListener("click", () => openEditor(exam));
    item.querySelector('[data-act="toggle"]').addEventListener("click", () => toggleExam(exam));
    item.querySelector('[data-act="delete"]').addEventListener("click", () => deleteExam(exam));
    box.appendChild(item);
  });
}

function examLink(code) {
  const base = location.href.split("/").slice(0, -1).join("/");
  return base + "/index.html?e=" + code;
}

async function toggleExam(exam) {
  const newPublished = !exam.is_published;
  const { error } = await sb.from("exams").update({ is_published: newPublished, is_open: newPublished }).eq("id", exam.id);
  if (error) { alert("تعذر التحديث: " + error.message); return; }
  goDashboard();
}

async function deleteExam(exam) {
  if (!confirm(`هل تريد حذف اختبار «${exam.title}» وكل نتائجه نهائياً؟`)) return;
  const { error } = await sb.from("exams").delete().eq("id", exam.id);
  if (error) { alert("تعذر الحذف: " + error.message); return; }
  goDashboard();
}

// ===== محرر الاختبار =====
function openEditor(exam) {
  editingId = exam ? exam.id : null;
  editQuestions = [];
  $("editor-title").textContent = exam ? "تعديل اختبار" : "اختبار جديد";
  $("parse-alert").innerHTML = "";
  $("ed-raw").value = "";

  if (exam) {
    sb.from("questions").select("*").eq("exam_id", exam.id).order("position").then(({ data }) => {
      editQuestions = (data || []).map((q) => ({
        text: q.text, options: q.options, correct_index: q.correct_index,
      }));
      $("ed-title").value = exam.title;
      $("ed-class").value = exam.class_name || "";
      $("ed-duration").value = exam.duration_minutes;
      $("ed-points").value = 1;
      $("ed-onepage").checked = exam.one_question_per_page;
      $("ed-shuffle").checked = exam.shuffle_questions;
      $("ed-norepeat").checked = exam.prevent_repeat_email;
      $("ed-showcorrect").checked = exam.show_correct_answers;
      $("ed-visible-at").value = exam.results_visible_at ? toLocalInput(exam.results_visible_at) : "";
      renderQuestionsEditor();
    });
  } else {
    $("ed-title").value = "";
    $("ed-class").value = "";
    $("ed-duration").value = 30;
    $("ed-points").value = 1;
    $("ed-onepage").checked = true;
    $("ed-shuffle").checked = false;
    $("ed-norepeat").checked = true;
    $("ed-showcorrect").checked = false;
    $("ed-visible-at").value = "";
    renderQuestionsEditor();
  }
  showScreen("screen-editor");
}

function toLocalInput(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function renderQuestionsEditor() {
  const box = $("questions-editor");
  box.innerHTML = "";
  editQuestions.forEach((q, qi) => {
    const card = document.createElement("div");
    card.className = "q-editor";
    let inner = `<div class="q-editor-head">
        <strong>سؤال ${qi + 1}</strong>
        <button class="btn btn-danger btn-sm" data-del="${qi}">🗑️ حذف</button>
      </div>
      <textarea data-qtext="${qi}" rows="2" style="min-height:60px;">${escapeHtml(q.text)}</textarea>`;
    const letter = ["أ", "ب", "ج", "د"];
    q.options.forEach((opt, oi) => {
      inner += `<div class="opt-row">
        <input type="radio" name="correct-${qi}" data-correct-q="${qi}" data-correct-i="${oi}" ${q.correct_index === oi ? "checked" : ""} title="الإجابة الصحيحة">
        <span class="opt-label">${letter[oi]}</span>
        <input type="text" data-opt-q="${qi}" data-opt-i="${oi}" value="${escapeHtml(opt)}">
      </div>`;
    });
    card.innerHTML = inner;
    box.appendChild(card);
  });

  box.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
    editQuestions.splice(parseInt(b.dataset.del, 10), 1);
    renderQuestionsEditor();
  }));
  box.querySelectorAll("[data-qtext]").forEach((t) => t.addEventListener("input", () => {
    editQuestions[parseInt(t.dataset.qtext, 10)].text = t.value;
  }));
  box.querySelectorAll("[data-opt-q]").forEach((t) => t.addEventListener("input", () => {
    editQuestions[parseInt(t.dataset.optQ, 10)].options[parseInt(t.dataset.optI, 10)] = t.value;
  }));
  box.querySelectorAll("[data-correct-q]").forEach((r) => r.addEventListener("change", () => {
    editQuestions[parseInt(r.dataset.correctQ, 10)].correct_index = parseInt(r.dataset.correctI, 10);
  }));

  const perQ = parseFloat($("ed-points").value) || 1;
  $("q-count").textContent = editQuestions.length;
  $("q-total").textContent = (editQuestions.length * perQ).toFixed(1).replace(/\.0$/, "");
}

// المعالجة التلقائية
$("btn-parse").addEventListener("click", () => {
  const raw = $("ed-raw").value.trim();
  if (!raw) { showAlert("parse-alert", "الصق النص أولاً.", "error"); return; }
  const { questions, warnings } = parseQuestions(raw);
  if (!questions.length) {
    showAlert("parse-alert", "لم يتم التعرف على أسئلة في النص. تأكد من صيغة الأسئلة والخيارات والجواب.", "error");
    return;
  }
  editQuestions = editQuestions.concat(questions.map((q) => ({
    text: q.text, options: q.options, correct_index: q.correct_index,
  })));
  renderQuestionsEditor();
  let msg = `✅ تم تحويل ${questions.length} سؤال. راجعها وعدّلها أدناه قبل الحفظ.`;
  if (warnings.length) msg += `<br><br>⚠️ ملاحظات:<br>• ` + warnings.map(escapeHtml).join("<br>• ");
  showAlert("parse-alert", msg, warnings.length ? "warning" : "success");
  $("ed-raw").value = "";
});

// التوليد بالذكاء الاصطناعي
$("btn-ai").addEventListener("click", async () => {
  const raw = $("ed-raw").value.trim();
  if (!raw) { showAlert("parse-alert", "الصق المادة الدراسية أولاً ثم اضغط التوليد بالذكاء الاصطناعي.", "error"); return; }
  const count = parseInt($("ai-count").value, 10) || 10;
  $("btn-ai").disabled = true;
  $("btn-ai").textContent = "⏳ جارٍ التوليد…";
  try {
    const { data: { session } } = await sb.auth.getSession();
    const resp = await fetch(SUPABASE_URL + "/functions/v1/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + session.access_token,
        "apikey": SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ text: raw, count: count }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "فشل التوليد");
    editQuestions = editQuestions.concat((data.questions || []).map((q) => ({
      text: q.text, options: q.options, correct_index: q.correct_index,
    })));
    renderQuestionsEditor();
    showAlert("parse-alert", `🤖 أنشأ الذكاء الاصطناعي ${(data.questions || []).length} سؤالاً. راجعها بعناية وعدّل ما يلزم قبل الحفظ.`, "success");
    $("ed-raw").value = "";
  } catch (e) {
    showAlert("parse-alert", "تعذر التوليد بالذكاء الاصطناعي: " + e.message + " — يمكنك استخدام «معالجة تلقائية» بدلاً منه.", "error");
  }
  $("btn-ai").disabled = false;
  $("btn-ai").textContent = "🤖 توليد بالذكاء الاصطناعي";
});

// إضافة سؤال يدوياً
$("btn-add-q").addEventListener("click", () => {
  editQuestions.push({ text: "", options: ["", "", "", ""], correct_index: 0 });
  renderQuestionsEditor();
  window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
});

// حفظ الاختبار
$("btn-save-exam").addEventListener("click", async () => {
  const title = $("ed-title").value.trim();
  if (!title) { alert("اكتب عنوان الاختبار أولاً."); return; }
  if (!editQuestions.length) { alert("أضف أسئلة أولاً (معالجة تلقائية أو توليد بالذكاء الاصطناعي أو إضافة يدوية)."); return; }
  if (editQuestions.some((q) => !q.text.trim() || q.options.some((o) => !String(o).trim()))) {
    alert("هناك سؤال أو خيار فارغ. أكمل جميع الحقول.");
    return;
  }

  const payload = {
    title: title,
    class_name: $("ed-class").value.trim(),
    duration_minutes: Math.max(1, parseInt($("ed-duration").value, 10) || 30),
    one_question_per_page: $("ed-onepage").checked,
    shuffle_questions: $("ed-shuffle").checked,
    prevent_repeat_email: $("ed-norepeat").checked,
    show_correct_answers: $("ed-showcorrect").checked,
    results_visible_at: $("ed-visible-at").value ? new Date($("ed-visible-at").value).toISOString() : null,
    is_published: true,
    is_open: true,
  };

  $("btn-save-exam").disabled = true;
  $("btn-save-exam").textContent = "جارٍ الحفظ…";

  let examId = editingId;
  let code = null;
  if (examId) {
    const { error } = await sb.from("exams").update(payload).eq("id", examId);
    if (error) { saveFail(error); return; }
    const existing = exams.find((e) => e.id === examId);
    code = existing ? existing.code : null;
  } else {
    code = genCode();
    const { data, error } = await sb.from("exams").insert({ ...payload, code: code }).select().single();
    if (error) { saveFail(error); return; }
    examId = data.id;
    code = data.code;
  }

  const { error: delErr } = await sb.from("questions").delete().eq("exam_id", examId);
  if (delErr) { saveFail(delErr); return; }
  const rows = editQuestions.map((q, i) => ({
    exam_id: examId, position: i, text: q.text, options: q.options,
    correct_index: q.correct_index, points: parseFloat($("ed-points").value) || 1,
  }));
  const { error: qErr } = await sb.from("questions").insert(rows);
  if (qErr) { saveFail(qErr); return; }

  $("btn-save-exam").disabled = false;
  $("btn-save-exam").textContent = "💾 حفظ ونشر الاختبار";
  alert("✅ تم حفظ الاختبار ونشره!\n\nرابط الاختبار (انسخه وأرسله للطلاب):\n" + examLink(code));
  goDashboard();
});

function saveFail(error) {
  $("btn-save-exam").disabled = false;
  $("btn-save-exam").textContent = "💾 حفظ ونشر الاختبار";
  alert("تعذر الحفظ: " + error.message);
}

$("btn-cancel-edit").addEventListener("click", goDashboard);
$("btn-new-exam").addEventListener("click", () => openEditor(null));
$("btn-back-dash").addEventListener("click", goDashboard);

// ===== النتائج =====
async function showResults(exam) {
  currentResultsExam = exam;
  $("results-title").textContent = "نتائج: " + exam.title;
  $("results-search").value = "";
  showScreen("screen-results");

  const [{ data: attempts, error }, { data: questions }] = await Promise.all([
    sb.from("attempts").select("*").eq("exam_id", exam.id),
    sb.from("questions").select("*").eq("exam_id", exam.id).order("position"),
  ]);
  if (error) { alert("تعذر تحميل النتائج: " + error.message); return; }
  attemptsCache = attempts || [];
  currentResultsExam._questions = questions || [];
  renderResults();
}

$("results-search").addEventListener("input", renderResults);

function renderResults() {
  const exam = currentResultsExam;
  if (!exam) return;
  const term = $("results-search").value.trim().toLowerCase();
  const submitted = attemptsCache.filter((a) => a.submitted_at);
  const inProgress = attemptsCache.length - submitted.length;

  const sorted = [...submitted].sort((a, b) => (b.percentage || 0) - (a.percentage || 0));
  const avg = submitted.length ? Math.round(submitted.reduce((s, a) => s + (a.percentage || 0), 0) / submitted.length) : 0;
  const passed = submitted.filter((a) => (a.percentage || 0) >= 50).length;

  $("results-stats").innerHTML = `
    <div class="stat-box"><div class="num">${submitted.length}</div><div class="lbl">سلّموا الاختبار</div></div>
    <div class="stat-box"><div class="num">${inProgress}</div><div class="lbl">لم يسلموا بعد</div></div>
    <div class="stat-box"><div class="num">${avg}%</div><div class="lbl">المتوسط</div></div>
    <div class="stat-box"><div class="num">${passed}</div><div class="lbl">ناجحون (50%+)</div></div>`;

  const filtered = term
    ? sorted.filter((a) => a.student_name.toLowerCase().includes(term) || a.student_email.toLowerCase().includes(term))
    : sorted;

  $("results-body").innerHTML = filtered.length
    ? filtered.map((a, i) => `<tr>
        <td>${i + 1}</td>
        <td>${escapeHtml(a.student_name)}</td>
        <td style="direction:ltr; text-align:right;">${escapeHtml(a.student_email)}</td>
        <td><strong>${a.score ?? "—"}</strong> / ${a.total_points ?? "—"}</td>
        <td>${a.percentage !== null && a.percentage !== undefined ? a.percentage + "%" : "—"}</td>
        <td>${fmtDate(a.started_at)}</td>
        <td>${fmtDate(a.submitted_at)}</td>
      </tr>`).join("")
    : `<tr><td colspan="7" style="text-align:center; color:var(--muted);">${term ? "لا نتائج مطابقة للبحث." : "لم يسلم أي طالب بعد."}</td></tr>`;

  const qs = exam._questions || [];
  const wrongCounts = qs.map((q) => {
    let wrong = 0, answered = 0;
    submitted.forEach((a) => {
      const chosen = a.answers ? a.answers[q.id] : undefined;
      if (chosen !== undefined && chosen !== null) {
        answered++;
        if (String(chosen) !== String(q.correct_index)) wrong++;
      }
    });
    return { q: q, wrong: wrong, answered: answered };
  }).filter((x) => x.wrong > 0).sort((a, b) => b.wrong - a.wrong).slice(0, 10);

  $("wrong-stats").innerHTML = wrongCounts.length
    ? wrongCounts.map((x, i) => `<div class="exam-item" style="align-items:flex-start;">
        <div>
          <div class="exam-title">${i + 1}. ${escapeHtml(x.q.text)}</div>
          <div class="exam-meta">أخطأ فيه ${x.wrong} من ${x.answered} طالب أجاب عنه — الإجابة الصحيحة: ${["أ", "ب", "ج", "د", "هـ", "و"][x.q.correct_index]}</div>
        </div>
      </div>`).join("")
    : `<div class="alert alert-success" style="margin-top:10px;">لا توجد بيانات كافية أو لم يخطئ أحد في أي سؤال. 🎉</div>`;
}

// تصدير CSV
$("btn-export").addEventListener("click", () => {
  const exam = currentResultsExam;
  const submitted = attemptsCache.filter((a) => a.submitted_at)
    .sort((a, b) => (b.percentage || 0) - (a.percentage || 0));
  const rows = [["الترتيب", "الاسم", "البريد الإلكتروني", "الدرجة", "من", "النسبة %", "وقت البدء", "وقت التسليم"]];
  submitted.forEach((a, i) => rows.push([
    i + 1, a.student_name, a.student_email, a.score ?? "", a.total_points ?? "",
    a.percentage ?? "", fmtDate(a.started_at), fmtDate(a.submitted_at),
  ]));
  const csv = "\ufeff" + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `results-${exam.code || exam.id}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ===== الإقلاع =====
if (!sb) {
  showAlert("auth-alert", "⚠️ الموقع غير مربوط بقاعدة البيانات: أكمل تعبئة الملف js/config.js برابط المشروع ومفتاح anon ثم حدّث الصفحة.", "error");
} else {
  sb.auth.getSession().then(({ data: { session } }) => {
    if (session) goDashboard();
    else showScreen("screen-auth");
  });
}
