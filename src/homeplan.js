// The home learning plan: a page after each Template 3 and Template 4 letter with things to try at home
// in the subjects the letter is about. The activities, goal areas and rules come from the Family Plan in
// the teacher MAP dashboard (data/home_activities.json), and the goal area is picked the same way the
// dashboard picks it. Pure functions, no dependencies. Nothing here is tied to the page.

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

/**
 * One subject of the plan. subject: an entry of rules.subjects. nweaSubject: { rit, areas } from nwea.js, or
 * undefined. Returns the data the template needs, or null when there is no activity set for this grade.
 */
export function planSubject(plan, subject, nweaSubject, band) {
  const code = SUBJECT_CODE[subject.key];
  const areas = nweaSubject ? nweaSubject.areas.map((a) => ({ ...a, code: areaCode(plan, code, a.name) })) : [];
  const focus = nweaSubject ? pickFocusArea(areas, nweaSubject.rit, plan.area_gap_rit) : null;
  const known = focus && !focus.balanced && focus.code ? (plan.areas[code] || []).find((a) => a.code === focus.code && a.bands.includes(band)) : null;
  const set = plan.sets[`${code}.${band}.${known ? known.code : 'bal'}`];
  if (!set) return null;
  let focus_note;
  if (known) focus_note = `The area to work on first is ${known.label.charAt(0).toLowerCase()}${known.label.slice(1)}. These activities practise it.`;
  else if (focus) focus_note = 'No single area stands out in the results, so these activities build all-round skills in this subject.';
  else focus_note = 'These activities build all-round skills in this subject.';
  return {
    subject_label: subject.label,
    focus_note,
    activities: set.activities.map((a) => ({ title: a.title, text: a.text })),
    example_question: set.example.question,
    example_steps: set.example.steps.map((step) => ({ step })),
    example_answer: set.example.answer,
    area_code: known ? known.code : 'bal',
    reviewed: set.reviewed,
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
    s.data.plan_subjects = [];
    s.home_plan = false;
    if (!enabled || (s.template !== 'T3' && s.template !== 'T4')) continue;
    const band = gradeBand(s.grade);
    if (!band) continue;
    const mine = byId.get(key(s.student_id));
    const pct = (k) => (mine && mine.subjects[k] && Number.isFinite(mine.subjects[k].percentile) ? mine.subjects[k].percentile : 100);
    const subjects = rules.subjects.filter((sub) => s.outcomes[sub.key] === s.template).sort((a, b) => pct(a.key) - pct(b.key));
    const parts = subjects.map((sub) => planSubject(plan, sub, mine && mine.subjects[sub.key], band)).filter(Boolean);
    if (!parts.length) continue;
    parts.forEach((p) => { if (!p.reviewed) unreviewed.add(`${p.subject_label}, ${band}, ${p.area_code}`); });
    s.data.has_plan = true;
    s.data.plan_subjects = parts.map(({ area_code, reviewed, ...rest }) => rest);
    s.home_plan = true;
    plans += 1;
  }
  return { plans, unreviewed_sets: unreviewed.size };
}
