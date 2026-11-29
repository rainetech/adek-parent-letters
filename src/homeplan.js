// The home learning plan: pages after each Template 3 and Template 4 letter with, for each subject the letter
// is about, things to try at home, a worked example and practice questions with answers.
//   plan.sets      the Family Plan activities from the teacher MAP dashboard, by band and goal area
//   plan.more      this site's own further activities, by the same keys (data/home_activities_more.json)
//   plan.practice  the questions from the dashboard's practice booklets, by grade and goal area
// The goal area is picked the same way the dashboard picks it. Pure functions, no dependencies.

const SUBJECT_CODE = { eng_read: 'rd', eng_lang: 'lu', math: 'ma', sci: 'sc' };

/** Grade 3 to 5 -> '35', 6 to 8 -> '68', 9 to 12 -> '911'. Anything else -> null. */
export function gradeBand(grade) {
  const text = String(grade === undefined || grade === null ? '' : grade).trim();
  if (!/^\d{1,2}$/.test(text)) return null;
  const n = Number(text);
  if (n >= 3 && n <= 5) return '35';
  if (n >= 6 && n <= 8) return '68';
  if (n >= 9 && n <= 12) return '911';
  return null;
}

/** The goal area a name from an NWEA file belongs to ('num', 'voc', ...), or null. */
export function areaCode(plan, subject, name) {
  const text = String(name || '').trim();
  if (!text) return null;
  const found = (plan.areas[subject] || []).find((a) => new RegExp(a.match, a.flags).test(text));
  return found ? found.code : null;
}

/**
 * The goal area to point to, as the dashboard picks it: the weakest area, named only when it sits more than
 * the gap below the overall RIT, because an area score rests on far fewer questions than the overall score.
 * Returns null (no area scores), { balanced: true } or { balanced: false, name, code }.
 */
export function pickFocusArea(areas, overall, gap) {
  if (!Number.isFinite(overall)) return null;
  const scored = (areas || []).filter((a) => a && Number.isFinite(a.rit));
  if (!scored.length) return null;
  const weakest = scored.map((area) => ({ area, delta: area.rit - overall })).sort((a, b) => a.delta - b.delta)[0];
  if (!(weakest.delta < -gap)) return { balanced: true };
  return { balanced: false, name: weakest.area.name, code: weakest.area.code || null };
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** The answer as the adult sees it: the right option first, then the reason, as the dashboard's booklets print it. */
export function answerText(item) {
  if (!item.options.length) return item.a;
  const right = item.options[item.correct];
  const lead = `${LETTERS[item.correct]}. ${right}`;
  if (!item.a || item.a === right) return lead;
  return `${lead}${/[.)!?]$/.test(right) ? ' ' : '. '}${item.a}`;
}

/**
 * The practice questions for one subject: the grade's booklet section for the named goal area, or, when no
 * area stands out, a few questions from every area (Reading keeps to one section, because its questions are
 * about that section's texts: the weakest area, or the first section when there are no area scores).
 */
export function practiceFor(plan, code, grade, focusCode, weakestCode, perArea = 3) {
  const sections = (plan.areas[code] || []).map((a) => ({ code: a.code, sec: plan.practice[`${code}.${grade}.${a.code}`] })).filter((x) => x.sec);
  if (!sections.length) return null;
  const one = (x) => ({ passages: x.sec.passages, items: x.sec.items, example: x.sec.example, reviewed: x.sec.reviewed });
  const named = focusCode && sections.find((x) => x.code === focusCode);
  if (named) return one(named);
  if (code === 'rd') return one(sections.find((x) => x.code === weakestCode) || sections[0]);
  const mixed = sections.flatMap((x) => x.sec.items.slice(0, perArea));
  return { passages: [], items: mixed, example: null, reviewed: sections.every((x) => x.sec.reviewed) };
}

/**
 * One subject of the plan. subject: an entry of rules.subjects. nweaSubject: { rit, areas } from nwea.js, or
 * undefined. grade: the student's grade (3 to 9). Returns the data the template needs, or null when there is
 * no activity set for this grade.
 */
export function planSubject(plan, subject, nweaSubject, grade) {
  const band = gradeBand(grade);
  const code = SUBJECT_CODE[subject.key];
  const areas = nweaSubject ? nweaSubject.areas.map((a) => ({ ...a, code: areaCode(plan, code, a.name) })) : [];
  const focus = nweaSubject ? pickFocusArea(areas, nweaSubject.rit, plan.area_gap_rit) : null;
  const known = focus && !focus.balanced && focus.code ? (plan.areas[code] || []).find((a) => a.code === focus.code && a.bands.includes(band)) : null;
  const setKey = `${code}.${band}.${known ? known.code : 'bal'}`;
  const set = band && plan.sets[setKey];
  if (!set) return null;
  let focus_note;
  if (known) focus_note = `The area to work on first is ${known.label.charAt(0).toLowerCase()}${known.label.slice(1)}. These activities and questions practise it.`;
  else if (focus) focus_note = 'No single area stands out in the results, so these activities and questions build all-round skills in this subject.';
  else focus_note = 'These activities and questions build all-round skills in this subject.';

  const more = (plan.more && Array.isArray(plan.more[setKey]) && plan.more[setKey]) || [];
  const activities = [...set.activities.map((a) => ({ ...a, further: '' })), ...more]
    .map((a, i) => ({ n: String(i + 1), title: a.title.replace(/\.$/, ''), text: a.text, further: a.further || '', has_further: Boolean(a.further) }));

  const weakest = areas.filter((a) => a.code && Number.isFinite(a.rit)).sort((a, b) => a.rit - b.rit)[0];
  const practice = practiceFor(plan, code, Number(grade), known ? known.code : null, weakest ? weakest.code : null);
  const example = (practice && practice.example) || set.example;
  const questions = practice ? practice.items.map((item, i) => ({
    number: String(i + 1),
    q: item.q,
    options: item.options.map((text, j) => ({ letter: LETTERS[j], text })),
    has_line: !item.options.length,
  })) : [];
  return {
    subject_label: subject.label,
    focus_note,
    activities,
    example_question: example.question,
    example_steps: example.steps.map((step) => ({ step })),
    example_answer: example.answer,
    has_practice: questions.length > 0,
    practice_intro: questions.length
      ? `${questions.length} questions at Grade ${Number(grade)} level for your child to work through, a few at a time. Let them read each one twice before answering. The answers are on the last page, for you.`
      : '',
    passages: practice ? practice.passages.map((pa) => ({ title: pa.title, paragraphs: pa.paragraphs.map((text) => ({ text })) })) : [],
    questions,
    answers: practice ? practice.items.map((item, i) => ({ number: String(i + 1), answer: answerText(item) })) : [],
    area_code: known ? known.code : 'bal',
    reviewed: set.reviewed && (!practice || practice.reviewed),
  };
}

/**
 * Add the plan to every Template 3 and Template 4 letter in a prepare() result, in place.
 * Each letter's data gets has_plan and plan_subjects; the subjects are the ones the letter is about
 * (the template's own outcome), weakest first. With enabled false, every letter gets has_plan: false.
 * Returns { plans, unreviewed_sets } for the page to report.
 */
export function attachHomePlans(result, nwea, rules, plan, enabled = true) {
  const byId = new Map(((nwea && nwea.students) || []).map((s) => [s.id_key, s]));
  const key = (id) => String(id === null || id === undefined ? '' : id).trim().replace(/\.0+$/, '').replace(/^0+(?=.)/, '').toUpperCase();
  let plans = 0;
  const unreviewed = new Set();
  for (const s of result.students) {
    if (s.status !== 'letter' || !s.data) continue;
    s.data.has_plan = false;
    s.data.has_answers = false;
    s.data.plan_subjects = [];
    s.home_plan = false;
    if (!enabled || (s.template !== 'T3' && s.template !== 'T4')) continue;
    if (!gradeBand(s.grade)) continue;
    const mine = byId.get(key(s.student_id));
    const pct = (k) => (mine && mine.subjects[k] && Number.isFinite(mine.subjects[k].percentile) ? mine.subjects[k].percentile : 100);
    const subjects = rules.subjects.filter((sub) => s.outcomes[sub.key] === s.template).sort((a, b) => pct(a.key) - pct(b.key));
    const parts = subjects.map((sub) => planSubject(plan, sub, mine && mine.subjects[sub.key], s.grade)).filter(Boolean);
    if (!parts.length) continue;
    parts.forEach((p) => { if (!p.reviewed) unreviewed.add(`${p.subject_label}, ${gradeBand(s.grade)}, ${p.area_code}`); });
    s.data.has_plan = true;
    s.data.has_answers = parts.some((x) => x.has_practice);
    s.data.plan_subjects = parts.map(({ area_code, reviewed, ...rest }) => rest);
    s.home_plan = true;
    plans += 1;
  }
  return { plans, unreviewed_sets: unreviewed.size };
}
