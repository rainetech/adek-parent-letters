// The content of the home learning booklet (booklet.js): for each subject it works on, things to try at home, a
// worked example and practice questions with answers.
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

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/** Puts one activity set and its practice questions into the shape a booklet reads. */
function assemble(plan, subject, setKey, area, practice, focus_note, grade) {
  const set = plan.sets[setKey];
  if (!set) return null;
  const more = (plan.more && Array.isArray(plan.more[setKey]) && plan.more[setKey]) || [];
  const activities = [...set.activities.map((a) => ({ ...a, further: '' })), ...more]
    .map((a, i) => ({ n: String(i + 1), title: a.title.replace(/\.$/, ''), text: a.text, further: a.further || '', has_further: Boolean(a.further) }));
  const example = (practice && practice.example) || set.example;
  const questions = practice ? practice.items.map((item, i) => ({
    number: String(i + 1),
    q: item.q,
    options: item.options.map((text, j) => ({ letter: LETTERS[j], text })),
    has_line: !item.options.length,
  })) : [];
  return {
    key: subject.key,
    subject_label: subject.label,
    focus_label: area ? area.label : '',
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
    area_code: area ? area.code : 'bal',
    reviewed: set.reviewed && (!practice || practice.reviewed),
  };
}

/**
 * One subject of the plan. subject: an entry of rules.subjects. nweaSubject: { rit, areas } from nwea.js, or
 * undefined. grade: the student's grade (3 to 9). Returns the data a booklet needs, or null when there is
 * no activity set for this grade.
 */
export function planSubject(plan, subject, nweaSubject, grade) {
  const band = gradeBand(grade);
  if (!band) return null;
  const code = SUBJECT_CODE[subject.key];
  const areas = nweaSubject ? nweaSubject.areas.map((a) => ({ ...a, code: areaCode(plan, code, a.name) })) : [];
  const focus = nweaSubject ? pickFocusArea(areas, nweaSubject.rit, plan.area_gap_rit) : null;
  const known = focus && !focus.balanced && focus.code ? (plan.areas[code] || []).find((a) => a.code === focus.code && a.bands.includes(band)) : null;
  let focus_note;
  if (known) focus_note = `The area to work on first is ${lowerFirst(known.label)}. These activities and questions practise it.`;
  else if (focus) focus_note = 'No single area stands out in the results, so these activities and questions build all-round skills in this subject.';
  else focus_note = 'These activities and questions build all-round skills in this subject.';
  const weakest = areas.filter((a) => a.code && Number.isFinite(a.rit)).sort((a, b) => a.rit - b.rit)[0];
  const practice = practiceFor(plan, code, Number(grade), known ? known.code : null, weakest ? weakest.code : null);
  return assemble(plan, subject, `${code}.${band}.${known ? known.code : 'bal'}`, known || null, practice, focus_note, grade);
}

/** How many weeks one block of a booklet runs: each block works on one goal area. */
export const BLOCK_WEEKS = 4;

/**
 * One subject over several four-week blocks, each on a different goal area: the student's own areas weakest
 * first, then any the results do not score, in the plan's order. One block is the plan as planSubject makes it.
 * Returns an empty list when there is no activity set for the grade.
 */
export function planBlocks(plan, subject, nweaSubject, grade, blocks) {
  if (blocks <= 1) {
    const one = planSubject(plan, subject, nweaSubject, grade);
    return one ? [one] : [];
  }
  const band = gradeBand(grade);
  if (!band) return [];
  const code = SUBJECT_CODE[subject.key];
  const available = (plan.areas[code] || []).filter((area) => area.bands.includes(band) && plan.sets[`${code}.${band}.${area.code}`]);
  const scored = nweaSubject ? nweaSubject.areas.map((a) => ({ ...a, code: areaCode(plan, code, a.name) })) : [];
  const order = [];
  for (const mine of scored.filter((a) => a.code && Number.isFinite(a.rit)).sort((a, b) => a.rit - b.rit)) {
    const area = available.find((entry) => entry.code === mine.code);
    if (area && !order.includes(area)) order.push(area);
  }
  for (const area of available) if (!order.includes(area)) order.push(area);
  const focus = nweaSubject ? pickFocusArea(scored, nweaSubject.rit, plan.area_gap_rit) : null;
  const standsOut = Boolean(focus && !focus.balanced && focus.code && order[0] && focus.code === order[0].code);

  const out = [];
  for (const area of order.slice(0, blocks)) {
    const n = out.length;
    const label = lowerFirst(area.label);
    let focus_note;
    if (n > 0) focus_note = `Weeks ${n * BLOCK_WEEKS + 1} to ${(n + 1) * BLOCK_WEEKS} move on to ${label}.`;
    else if (standsOut) focus_note = `The area to work on first is ${label}. These activities and questions practise it.`;
    else focus_note = `No single area stands out in the results, so the booklet works through each area in turn, starting with ${label}.`;
    const part = assemble(plan, subject, `${code}.${band}.${area.code}`, area, practiceFor(plan, code, Number(grade), area.code, area.code), focus_note, grade);
    if (part) out.push(part);
  }
  // A subject with fewer areas than blocks ends on all-round practice, then goes round its areas again.
  if (out.length && out.length < blocks) {
    const allRound = assemble(plan, subject, `${code}.${band}.bal`, null, practiceFor(plan, code, Number(grade), null, order[0] ? order[0].code : null), 'These weeks build all-round skills in this subject.', grade);
    if (allRound) out.push(allRound);
    for (let i = 0; out.length < blocks; i += 1) out.push(out[i]);
  }
  return out.slice(0, blocks);
}
