-- ============================================================
-- مصنع الاختبارات الذكي — مخطط قاعدة البيانات + سياسات الأمان
-- انسخ هذا الملف كاملاً والصقه في: Supabase > SQL Editor > New query > Run
-- ============================================================

create extension if not exists pgcrypto;

-- ===== جدول الاختبارات =====
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  code text not null unique,
  class_name text default '',
  duration_minutes int not null default 30,
  one_question_per_page boolean not null default true,
  shuffle_questions boolean not null default false,
  prevent_repeat_email boolean not null default true,
  show_correct_answers boolean not null default false,
  results_visible_at timestamptz,
  is_published boolean not null default false,
  is_open boolean not null default true,
  created_at timestamptz not null default now()
);

-- ===== جدول الأسئلة (الإجابة الصحيحة محمية ولا تُرسل للطلاب) =====
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  position int not null default 0,
  text text not null,
  options jsonb not null,
  correct_index int not null check (correct_index >= 0),
  points numeric not null default 1 check (points > 0)
);

-- ===== جدول المحاولات (الطلاب ونتائجهم) =====
create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  student_name text not null,
  student_email text not null,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score numeric,
  total_points numeric,
  percentage numeric,
  answers jsonb not null default '{}'::jsonb
);

create index if not exists idx_questions_exam on public.questions (exam_id, position);
create index if not exists idx_attempts_exam on public.attempts (exam_id);
create index if not exists idx_attempts_email on public.attempts (lower(student_email));

-- ============================================================
-- تفعيل حماية RLS على كل الجداول
-- ============================================================
alter table public.exams enable row level security;
alter table public.questions enable row level security;
alter table public.attempts enable row level security;

-- المعلم: وصول كامل لاختباراته فقط
drop policy if exists "exams_owner_all" on public.exams;
create policy "exams_owner_all" on public.exams
  for all to authenticated
  using (owner = auth.uid())
  with check (owner = auth.uid());

-- الزوار: قراءة الاختبارات المنشورة فقط
drop policy if exists "exams_public_read" on public.exams;
create policy "exams_public_read" on public.exams
  for select to anon
  using (is_published = true);

-- المعلم: وصول كامل لأسئلة اختباراته فقط
drop policy if exists "questions_owner_all" on public.questions;
create policy "questions_owner_all" on public.questions
  for all to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_id and e.owner = auth.uid()))
  with check (exists (select 1 from public.exams e where e.id = exam_id and e.owner = auth.uid()));

-- المعلم: وصول كامل لنتائج اختباراته فقط
drop policy if exists "attempts_owner_all" on public.attempts;
create policy "attempts_owner_all" on public.attempts
  for all to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_id and e.owner = auth.uid()))
  with check (exists (select 1 from public.exams e where e.id = exam_id and e.owner = auth.uid()));

-- الزوار: لا يمكنهم قراءة أي محاولة مباشرة (النتائج تُجلب عبر دالة محمية فقط)

-- ============================================================
-- عرض عام للأسئلة بدون الإجابة الصحيحة (لعرضها للطالب)
-- ============================================================
drop view if exists public.public_questions;
create view public.public_questions as
select q.id, q.exam_id, q.position, q.text, q.options, q.points
from public.questions q
join public.exams e on e.id = q.exam_id
where e.is_published;

grant select on public.public_questions to anon, authenticated;
revoke all on public.questions from anon;

-- ============================================================
-- دالة بدء محاولة (تتحقق من النشر والإغلاق ومنع التكرار)
-- ============================================================
create or replace function public.start_attempt(p_exam_id uuid, p_name text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exam public.exams%rowtype;
  v_existing public.attempts%rowtype;
  v_new public.attempts%rowtype;
begin
  select * into v_exam from public.exams where id = p_exam_id and is_published;
  if not found then
    raise exception 'EXAM_NOT_FOUND';
  end if;
  if not v_exam.is_open then
    raise exception 'EXAM_CLOSED';
  end if;

  if v_exam.prevent_repeat_email then
    select * into v_existing from public.attempts
    where exam_id = p_exam_id and lower(student_email) = lower(p_email)
    order by started_at desc limit 1;
    if found then
      if v_existing.submitted_at is not null then
        raise exception 'DUPLICATE_EMAIL';
      end if;
      -- محاولة قديمة غير مسلّمة تجاوزت مدتها بكثير: تُحذف ويُسمح ببداية جديدة
      if v_existing.started_at < now() - ((v_exam.duration_minutes + 15) * interval '1 minute') then
        delete from public.attempts where id = v_existing.id;
      else
        return jsonb_build_object('attempt_id', v_existing.id, 'started_at', v_existing.started_at);
      end if;
    end if;
  end if;

  insert into public.attempts (exam_id, student_name, student_email)
  values (p_exam_id, p_name, p_email)
  returning * into v_new;

  return jsonb_build_object('attempt_id', v_new.id, 'started_at', v_new.started_at);
end $$;

-- ============================================================
-- دالة تسليم المحاولة: التصحيح يتم داخل الخادم (لا يمكن التلاعب)
-- ============================================================
create or replace function public.submit_attempt(p_attempt_id uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempt public.attempts%rowtype;
  v_exam public.exams%rowtype;
  v_total numeric := 0;
  v_score numeric := 0;
  v_q record;
  v_correct boolean;
begin
  select * into v_attempt from public.attempts where id = p_attempt_id;
  if not found then
    raise exception 'ATTEMPT_NOT_FOUND';
  end if;
  if v_attempt.submitted_at is not null then
    raise exception 'ALREADY_SUBMITTED';
  end if;

  select * into v_exam from public.exams where id = v_attempt.exam_id;
  if v_exam.duration_minutes > 0 and now() > v_attempt.started_at + ((v_exam.duration_minutes + 15) * interval '1 minute') then
    raise exception 'EXPIRED';
  end if;

  for v_q in select id, correct_index, points from public.questions where exam_id = v_attempt.exam_id
  loop
    v_total := v_total + v_q.points;
    v_correct := (coalesce(p_answers ->> v_q.id::text, '') = v_q.correct_index::text);
    if v_correct then
      v_score := v_score + v_q.points;
    end if;
  end loop;

  update public.attempts
  set answers = p_answers,
      submitted_at = now(),
      score = v_score,
      total_points = v_total,
      percentage = case when v_total > 0 then round((v_score / v_total) * 100) else 0 end
  where id = p_attempt_id;

  return jsonb_build_object('score', v_score, 'total', v_total);
end $$;

-- ============================================================
-- دالة نتيجة الطالب (تحترم موعد ظهور النتيجة وإظهار الإجابات)
-- ============================================================
create or replace function public.get_my_result(p_exam_id uuid, p_email text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'submitted_at', a.submitted_at,
    'score', a.score,
    'total_points', a.total_points,
    'percentage', a.percentage,
    'details', case
      when e.show_correct_answers
       and (e.results_visible_at is null or e.results_visible_at <= now())
      then (
        select jsonb_agg(
          jsonb_build_object(
            'text', q.text,
            'options', q.options,
            'chosen', a.answers ->> q.id::text,
            'correct_index', q.correct_index,
            'is_correct', (coalesce(a.answers ->> q.id::text, '') = q.correct_index::text)
          ) order by q.position
        )
        from public.questions q
        where q.exam_id = a.exam_id
      )
      else null
    end
  )
  from public.attempts a
  join public.exams e on e.id = a.exam_id
  where a.exam_id = p_exam_id
    and lower(a.student_email) = lower(p_email)
    and (e.results_visible_at is null or e.results_visible_at <= now());
$$;

grant execute on function public.start_attempt(uuid, text, text) to anon, authenticated;
grant execute on function public.submit_attempt(uuid, jsonb) to anon, authenticated;
grant execute on function public.get_my_result(uuid, text) to anon, authenticated;
