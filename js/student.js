/* صفحة الطالب: تسجيل البيانات، أداء الاختبار، النتيجة */

let sb = null;
try {
  const cfgOk = typeof SUPABASE_URL === "string" && SUPABASE_URL.startsWith("https://")
    && !SUPABASE_URL.includes("PASTE_")
    && typeof SUPABASE_ANON_KEY === "string" && SUPABASE_ANON_KEY.length > 20;
  if (cfgOk) sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
} catch (e) { }

if (!sb) {
  document.getElementById("screen-loading").classList.remove("active");
  document.getElementById("screen-error").classList.add("active");
  document.getElementById("error-message").textContent =
    "⚠️ الموقع غير مربوط بقاعدة البيانات بعد. يجب تعبئة الملف js/config.js برابط المشروع ومفتاح anon ثم تحديث الصفحة.";
  throw new Error("Supabase config missing in js/config.js");
}

const state = {
  exam: null,
  questions: [],
  answers: {},       // question_id -> index
  attemptId: null,
  startedAt: null,
  deadline: null,
  timerInterval: null,
  currentQ: 0,
  submitted: false,
};

const $ = (id) => document.getElementById(id);
const screens = ["screen-loading", "screen-error", "screen-register", "screen-exam", "screen-result"];

function showScreen(name) {
  screens.forEach((s) => $(s).classList.toggle("active", s === name));
  window.scrollTo(0, 0);
}

function showAlert(boxId, message, type) {
  $(boxId).innerHTML = `<div class="alert alert-${type}">${escapeHtml(message)}</div>`;
}

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}

function examKey() {
  return "quizfactory_" + state.exam.id;
}

function saveProgress() {
  try {
    localStorage.setItem(examKey(), JSON.stringify({
      email: $("inp-email").value.trim(),
      name: $("inp-name").value.trim(),
      attempt_id: state.attemptId,
      started_at: state.startedAt,
      answers: state.answers,
      current_q: state.currentQ,
    }));
  } catch (e) { /* التخزين المحلي غير متاح */ }
}

function clearProgress() {
  try { localStorage.removeItem(examKey()); } catch (e) { }
}

// ===== تحميل الاختبار =====
async function loadExam() {
  const params = new URLSearchParams(location.search);
  const key = params.get("e");
  if (!key) {
    $("error-message").textContent = "لا يوجد اختبار محدد في الرابط.";
    showScreen("screen-error");
    return;
  }
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
  let query = sb.from("exams").select("*").eq("is_published", true);
  query = isUuid ? query.eq("id", key) : query.eq("code", key);
  const { data: exam, error } = await query.maybeSingle();
  if (error || !exam) {
    $("error-message").textContent = "الاختبار غير موجود أو غير منشور. تأكد من صحة الرابط أو راجع معلمك.";
    showScreen("screen-error");
    return;
  }
  state.exam = exam;

  const info = [];
  info.push(`⏱️ المدة: ${exam.duration_minutes} دقيقة`);
  if (exam.class_name) info.push(`🏫 الفصل: ${exam.class_name}`);
  if (exam.prevent_repeat_email) info.push("📩 مسموح بمحاولة واحدة لكل بريد إلكتروني");
  $("exam-title-reg").textContent = exam.title;
  $("exam-info").innerHTML = info.join(" • ");

  // استئناف محاولة سابقة من نفس الجهاز
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(examKey()) || "null"); } catch (e) { }
  if (saved && saved.attempt_id) {
    state.attemptId = saved.attempt_id;
    state.startedAt = saved.started_at;
    state.answers = saved.answers || {};
    state.currentQ = saved.current_q || 0;
    const { data: qs } = await sb.from("public_questions").select("*").eq("exam_id", exam.id).order("position");
    state.questions = exam.shuffle_questions ? shuffle([...(qs || [])]) : (qs || []);
    startTimer();
    renderQuestions();
    showScreen("screen-exam");
    return;
  }

  showScreen("screen-register");
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ===== بدء المحاولة =====
async function startExam() {
  const name = $("inp-name").value.trim();
  const email = $("inp-email").value.trim();
  if (!name || name.length < 2) { showAlert("reg-alert", "يرجى إدخال اسمك الكامل.", "error"); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAlert("reg-alert", "يرجى إدخال بريد إلكتروني صحيح.", "error"); return; }

  $("btn-start").disabled = true;
  const { data, error } = await sb.rpc("start_attempt", {
    p_exam_id: state.exam.id, p_name: name, p_email: email,
  });
  $("btn-start").disabled = false;

  if (error) {
    const msg = error.message || "";
    if (msg.includes("EXAM_CLOSED")) showAlert("reg-alert", "⛔ هذا الاختبار مغلق حالياً.", "error");
    else if (msg.includes("DUPLICATE_EMAIL")) showAlert("reg-alert", "⛔ سبق أن شاركت في هذا الاختبار بنفس البريد الإلكتروني، ولا يُسمح بإعادة المشاركة.", "error");
    else if (msg.includes("EXAM_NOT_FOUND")) showAlert("reg-alert", "الاختبار غير متاح.", "error");
    else showAlert("reg-alert", "تعذر بدء الاختبار. تحقق من الاتصال وحاول مرة أخرى.", "error");
    return;
  }

  state.attemptId = data.attempt_id;
  state.startedAt = data.started_at;

  const { data: qs } = await sb.from("public_questions").select("*").eq("exam_id", state.exam.id).order("position");
  state.questions = state.exam.shuffle_questions ? shuffle([...(qs || [])]) : (qs || []);

  if (!state.questions.length) {
    showAlert("reg-alert", "لا توجد أسئلة في هذا الاختبار بعد. راجع معلمك.", "error");
    return;
  }

  state.answers = {};
  state.currentQ = 0;
  startTimer();
  renderQuestions();
  saveProgress();
  showScreen("screen-exam");
}

// ===== المؤقت =====
function startTimer() {
  const start = new Date(state.startedAt).getTime();
  state.deadline = start + state.exam.duration_minutes * 60 * 1000;
  updateTimer();
  state.timerInterval = setInterval(() => {
    if (updateTimer()) {
      clearInterval(state.timerInterval);
      if (!state.submitted) {
        alert("انتهى وقت الاختبار — سيتم التسليم تلقائياً الآن.");
        submitExam();
      }
    }
  }, 1000);
}

function updateTimer() {
  const remaining = state.deadline - Date.now();
  if (remaining <= 0) {
    $("timer").textContent = "00:00";
    $("timer").classList.add("danger");
    return true;
  }
  const m = Math.floor(remaining / 60000);
  const s = Math.floor((remaining % 60000) / 1000);
  $("timer").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  if (m < 2) $("timer").classList.add("danger");
  return false;
}

// ===== عرض الأسئلة =====
function renderQuestions() {
  const area = $("questions-area");
  const onePerPage = state.exam.one_question_per_page;
  const list = onePerPage ? [state.questions[state.currentQ]] : state.questions;

  let html = "";
  list.forEach((q) => {
    const qIndex = state.questions.indexOf(q) + 1;
    html += `<div class="question-card" data-qid="${q.id}">
      <span class="q-number">السؤال ${qIndex} من ${state.questions.length}</span>
      <div class="q-text">${escapeHtml(q.text)}</div>`;
    q.options.forEach((opt, i) => {
      const selected = state.answers[q.id] === i;
      html += `<button type="button" class="option-btn ${selected ? "selected" : ""}" data-qid="${q.id}" data-opt="${i}">
        <span class="opt-letter">${["أ", "ب", "ج", "د", "هـ", "و"][i]}</span>
        <span>${escapeHtml(opt)}</span>
      </button>`;
    });
    html += `</div>`;
  });
  area.innerHTML = html;

  area.querySelectorAll(".option-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const qid = btn.dataset.qid;
      state.answers[qid] = parseInt(btn.dataset.opt, 10);
      area.querySelectorAll(`.option-btn[data-qid="${qid}"]`).forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      saveProgress();
      updateProgress();
    });
  });

  updateProgress();

  const answered = Object.keys(state.answers).length;
  const last = state.currentQ >= state.questions.length - 1;
  $("nav-btns").classList.toggle("hidden", !onePerPage);
  $("btn-prev").disabled = state.currentQ === 0;
  $("btn-next").textContent = last ? "آخر سؤال ›" : "التالي ›";
  $("btn-submit").classList.toggle("hidden", !(last || !onePerPage));
  $("btn-submit").textContent = answered < state.questions.length
    ? `✅ تسليم الاختبار (تبقّى ${state.questions.length - answered} سؤال بلا إجابة)`
    : "✅ تسليم الاختبار";
}

function updateProgress() {
  const answered = Object.keys(state.answers).length;
  const pct = state.questions.length ? Math.round(answered / state.questions.length * 100) : 0;
  $("progress-fill").style.width = pct + "%";
  $("progress-label").textContent = `أجبت على ${answered} من ${state.questions.length}`;
}

function goToQuestion(i) {
  state.currentQ = Math.max(0, Math.min(state.questions.length - 1, i));
  renderQuestions();
  saveProgress();
  window.scrollTo(0, 0);
}

// ===== التسليم =====
async function submitExam() {
  if (state.submitted) return;
  state.submitted = true;
  if (state.timerInterval) clearInterval(state.timerInterval);
  const unanswered = state.questions.length - Object.keys(state.answers).length;
  if (unanswered > 0 && !confirm(`لديك ${unanswered} سؤال بلا إجابة. هل تريد التسليم على أي حال؟`)) {
    state.submitted = false;
    return;
  }

  $("btn-submit").disabled = true;
  $("btn-submit").textContent = "جارٍ التسليم…";

  const { error } = await sb.rpc("submit_attempt", {
    p_attempt_id: state.attemptId,
    p_answers: state.answers,
  });

  if (error) {
    state.submitted = false;
    $("btn-submit").disabled = false;
    $("btn-submit").textContent = "✅ تسليم الاختبار";
    alert("تعذر التسليم: " + (error.message || "خطأ غير معروف") + "\nحاول مرة أخرى.");
    return;
  }

  clearProgress();
  showResult();
}

async function showResult() {
  showScreen("screen-result");
  $("result-message").textContent = "جارٍ جلب النتيجة…";
  const { data: result } = await sb.rpc("get_my_result", {
    p_exam_id: state.exam.id,
    p_email: $("inp-email").value.trim(),
  });

  if (!result || result.submitted_at === null || result.submitted_at === undefined) {
    $("result-message").textContent = "تم حفظ إجاباتك بنجاح.";
    return;
  }
  if (result.percentage === null) {
    $("result-message").textContent = "تم حفظ إجاباتك بنجاح. ستظهر نتيجتك في الموعد الذي يحدده المعلم.";
    return;
  }

  $("result-message").textContent = "هذه نتيجتك في الاختبار:";
  const pct = Math.round(result.percentage);
  const nCorrect = result.details ? result.details.filter((d) => d.is_correct).length : null;
  const nWrong = result.details ? result.details.length - nCorrect : null;

  let html = `<div class="score-circle" style="--pct:${pct}">
      <div class="inner"><span class="pct">${pct}%</span><span class="lbl">الدرجة ${result.score} من ${result.total_points}</span></div>
    </div>`;
  if (nCorrect !== null) {
    html += `<div class="stats-grid">
      <div class="stat-box"><div class="num" style="color:var(--success)">${nCorrect}</div><div class="lbl">إجابات صحيحة</div></div>
      <div class="stat-box"><div class="num" style="color:var(--danger)">${nWrong}</div><div class="lbl">إجابات خاطئة</div></div>
    </div>`;
  }
  $("result-score").innerHTML = html;

  if (result.details) {
    let d = "<h3 style='margin-top:18px;'>تفصيل الإجابات</h3>";
    result.details.forEach((item) => {
      d += `<div class="question-card">
        <span class="q-number" style="background:${item.is_correct ? "var(--success)" : "var(--danger)"}">${item.is_correct ? "✔ صحيحة" : "✘ خاطئة"}</span>
        <div class="q-text">${escapeHtml(item.text)}</div>`;
      item.options.forEach((opt, j) => {
        const isCorrect = j === item.correct_index;
        const isChosen = String(item.chosen) === String(j);
        let cls = "";
        if (isCorrect) cls = "correct";
        else if (isChosen) cls = "wrong";
        d += `<div class="option-btn ${cls}" style="cursor:default">
          <span class="opt-letter">${["أ", "ب", "ج", "د", "هـ", "و"][j]}</span>
          <span>${escapeHtml(opt)}${isCorrect ? " ✔" : (isChosen ? " ✘ (إجابتك)" : "")}</span>
        </div>`;
      });
      d += `</div>`;
    });
    $("result-details").innerHTML = d;
  }
}

// ===== ربط الأحداث =====
$("btn-start").addEventListener("click", startExam);
$("btn-next").addEventListener("click", () => goToQuestion(state.currentQ + 1));
$("btn-prev").addEventListener("click", () => goToQuestion(state.currentQ - 1));
$("btn-submit").addEventListener("click", submitExam);

loadExam();
