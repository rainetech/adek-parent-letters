// The home learning booklet: a print-ready PDF for one child that takes the family from where the child is now
// to their growth goal. A cover, the results and the goal in each subject, four weeks of short activities with a
// tick-off grid, practice questions and, last, the answers for the adult.
//
// Two halves, both free of the page:
//   bookletModel()   what one child's booklet says (plain data, so it is unit-tested)
//   buildBooklets()  draws any number of booklets into one PDF with jsPDF, which is passed in
// The activities and questions come from data/home_activities.json through homeplan.js.

import { BLOCK_WEEKS, gradeBand, planBlocks } from './homeplan.js';

export const BOOKLET = { weeks: 4, max_subjects: 3, minutes: 15, sessions: 3 };

/** How long a booklet can run. Past four weeks it works in four-week blocks, each on the next goal area of a subject. */
export const BOOKLET_LENGTHS = [4, 8, 12];

const WEEK_THEMES = ['Getting started', 'Building the habit', 'Stretching further', 'Showing what you know'];
const LATER_THEMES = ['A new area', 'Building on it', 'Stretching further', 'Showing what you know'];

/** The colours and logo a booklet is drawn in. A school's own brand replaces primary, accent and logo. */
export const DEFAULT_THEME = {
  primary: '2B5C8A',
  accent: 'E07B1A',
  // [fill, text] for each performance level, the same scale as the letters.
  levels: {
    High: ['2B5C8A', 'FFFFFF'],
    'High average': ['CFE0F0', '1F4468'],
    Average: ['E6ECF2', '33475C'],
    'Low average': ['FCE3C7', '8A4A0C'],
    Low: ['F6C08A', '6B3405'],
  },
  logo: null, // { data: dataURL or Uint8Array, format: 'PNG' | 'JPEG', width, height } in pixels
};

// ---------- What the booklet says ----------

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());
const lowerFirst = (t) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const idKey = (id) => clean(id).replace(/\.0+$/, '').replace(/^0+(?=.)/, '').toUpperCase();

/** "ARYA MARTIN" -> "Arya Martin". A name already in mixed case is left as it is. */
export function tidyName(name) {
  const text = clean(name).replace(/\s+/g, ' ');
  if (!text || /\p{Ll}/u.test(text)) return text;
  return text.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}

/** The name to use in a sentence: the first name, or "your child" when there is none to use. */
export function firstName(name) {
  const first = tidyName(name).split(' ')[0] || '';
  return /^\p{L}[\p{L}\-'’]+$/u.test(first) ? first : 'your child';
}

const possessive = (name) => `${name}'s`;
const numberWord = (n) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'][n] || String(n);
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/** Who gets a booklet: 'support' (Templates 3 and 4), 'all' (every child with a letter) or 'none'. */
export function wantsBooklet(student, audience) {
  if (!student || student.status !== 'letter' || audience === 'none') return false;
  if (!gradeBand(student.grade)) return false;
  return audience === 'all' ? true : student.template === 'T3' || student.template === 'T4';
}

/** Consecutive question numbers shared out over the weeks: 12 questions over 4 weeks -> 1-3, 4-6, 7-9, 10-12. */
export function shareQuestions(count, weeks) {
  const out = [];
  let from = 1;
  for (let w = 0; w < weeks; w += 1) {
    const size = Math.floor(count / weeks) + (w < count % weeks ? 1 : 0);
    out.push(size ? { from, to: from + size - 1 } : null);
    from += size;
  }
  return out;
}

/**
 * One child's booklet as plain data, or null when there is nothing to put in it (no activities for the grade).
 *   student     an entry of prepare().students with status 'letter'
 *   mapStudent  the same child in readNweaFiles().students, or undefined
 *   rules       data/letter_rules.json
 *   plan        data/home_activities.json with `more` added
 *   length      4, 8 or 12 weeks
 */
export function bookletModel(student, mapStudent, rules, plan, length = 4) {
  if (!student || student.status !== 'letter' || !student.data || !gradeBand(student.grade)) return null;
  const data = student.data;
  const map = (mapStudent && mapStudent.subjects) || {};
  const pct = (key) => (map[key] && Number.isFinite(map[key].percentile) ? map[key].percentile : 100);
  const support = student.template === 'T3' || student.template === 'T4';
  const tested = rules.subjects.filter((sub) => student.outcomes[sub.key]);

  // The subjects the booklet works on: the ones the letter is about, weakest first. For a child who is on track,
  // the two subjects with the most room to grow.
  const chosen = (support ? tested.filter((sub) => student.outcomes[sub.key] === student.template) : tested)
    .slice().sort((a, b) => pct(a.key) - pct(b.key))
    .slice(0, support ? BOOKLET.max_subjects : 2);
  const blockCount = Math.max(1, Math.round(length / BLOCK_WEEKS));
  const parts = chosen.map((sub) => planBlocks(plan, sub, map[sub.key], student.grade, blockCount)).filter((blocks) => blocks.length === blockCount);
  if (!parts.length) return null;
  const focusKeys = new Set(parts.map((blocks) => blocks[0].key));

  const name = tidyName(student.student_name);
  const first = firstName(student.student_name);

  const results = tested.map((sub) => {
    const m = map[sub.key] || {};
    const areas = (m.areas || []).filter((a) => a && Number.isFinite(a.rit));
    const strongest = areas.length >= 2 ? areas.slice().sort((a, b) => b.rit - a.rit)[0].name : '';
    return {
      key: sub.key,
      label: sub.label,
      short: shortLabel(sub.label),
      prose: sub.prose || lowerFirst(sub.label),
      mark: data[`${sub.key}_mark`] || '',
      percentile: Number.isFinite(m.percentile) ? m.percentile : null,
      percentile_text: data[`${sub.key}_pct`] || '',
      level: data[`${sub.key}_level`] || '',
      rit: Number.isFinite(m.rit) ? Math.round(m.rit) : null,
      goal: m.goal && Number.isFinite(m.goal.rit) ? { rit: m.goal.rit, growth: m.goal.growth, by: m.goal.by || '' } : null,
      strongest,
      in_booklet: focusKeys.has(sub.key),
    };
  });
  const resultOf = (key) => results.find((r) => r.key === key);

  const startOf = (label) => (label ? capital(lowerFirst(label)) : 'All-round practice');
  const subjects = parts.map((planned) => {
    const r = resultOf(planned[0].key);
    let goal_line = '';
    if (r.rit !== null && r.goal) {
      goal_line = r.goal.growth > 0
        ? `From RIT ${r.rit} now to RIT ${r.goal.rit}${r.goal.by ? ` by ${r.goal.by}` : ''}: ${r.goal.growth} ${r.goal.growth === 1 ? 'point' : 'points'} of growth.`
        : `To stay at RIT ${r.rit} or above${r.goal.by ? ` in ${r.goal.by}` : ''}.`;
    }
    // Four weeks of the subject on one goal area: its activities, a worked example and its practice questions.
    const blocks = planned.map((p, i) => ({
      n: i + 1,
      from: i * BLOCK_WEEKS + 1,
      to: (i + 1) * BLOCK_WEEKS,
      focus_label: p.focus_label,
      start_with: startOf(p.focus_label),
      focus_note: p.focus_note,
      activities: p.activities.map((a) => ({ title: a.title, text: a.text, further: a.further || '' })),
      example: { question: p.example_question, steps: p.example_steps.map((x) => x.step), answer: p.example_answer },
      passages: p.passages.map((pa) => ({ title: pa.title, paragraphs: pa.paragraphs.map((x) => x.text) })),
      questions: p.questions.map((q) => ({ n: Number(q.number), q: q.q, options: q.options.map((o) => ({ letter: o.letter, text: o.text })) })),
      answers: p.answers.map((a) => ({ n: Number(a.number), text: a.answer })),
      area_code: p.area_code,
      reviewed: p.reviewed,
    }));
    return {
      key: planned[0].key,
      label: planned[0].subject_label,
      short: r.short,
      prose: r.prose,
      start_with: blocks[0].start_with,
      then: blocks.slice(1).map((b) => b.start_with),
      strongest: r.strongest,
      rit: r.rit,
      goal: r.goal,
      goal_line,
      blocks,
      reviewed: blocks.every((b) => b.reviewed),
    };
  });

  // The weeks, four to a block. Each week has one activity for each subject (two when the booklet is about one
  // subject), then a quick check: a few of the block's practice questions. The last week of a block in a
  // one-subject booklet repeats favourites.
  const single = subjects.length === 1;
  const range = (c) => (c.from === c.to ? `question ${c.from}` : `questions ${c.from} to ${c.to}`);
  const weeks = [];
  for (let w = 0; w < blockCount * BLOCK_WEEKS; w += 1) {
    const b = Math.floor(w / BLOCK_WEEKS);
    const at = w % BLOCK_WEEKS;
    const sessions = [];
    subjects.forEach((s) => {
      const activities = s.blocks[b].activities;
      const picks = single ? (at < 3 ? [activities[at], activities[3 + at]] : []) : [activities[at]];
      picks.filter(Boolean).forEach((a) => sessions.push({ kind: 'activity', subject: s.short, key: s.key, title: a.title, text: a.text, further: a.further }));
    });
    if (!sessions.length) {
      sessions.push({
        kind: 'choice', subject: subjects[0].short, key: subjects[0].key, title: 'Your favourites, one step harder',
        text: `Choose the two activities ${first} enjoyed most${b ? ' in the last three weeks' : ''} and do them again. This time make them a little harder: bigger numbers, a longer text, or less help from you.`,
        further: '',
      });
    }
    const checks = subjects.map((s) => {
      const share = shareQuestions(s.blocks[b].questions.length, BLOCK_WEEKS)[at];
      return share ? { subject: s.short, key: s.key, block: b + 1, from: share.from, to: share.to } : null;
    }).filter(Boolean);
    let check_text = '';
    if (checks.length === 1) check_text = `Quick check: ${range(checks[0])}.`;
    else if (checks.length) check_text = `Quick check: ${checks.map((c) => `${c.subject} ${range(c)}`).join(', ')}.`;
    weeks.push({ n: w + 1, block: b + 1, theme: (b ? LATER_THEMES : WEEK_THEMES)[at], sessions, checks, check_text });
  }

  const others = results.filter((r) => !r.in_booklet && student.outcomes[r.key] !== 'T2').map((r) => r.prose);
  const intro = support
    ? `${possessive(capital(first))} letter explains the results in full. This booklet turns them into a plan you can follow at home: about ${BOOKLET.minutes} minutes, ${numberWord(BOOKLET.sessions)} times a week, for ${numberWord(weeks.length)} weeks.`
    : `${capital(first)} is on track. This booklet gives you short activities to keep that progress going at home: about ${BOOKLET.minutes} minutes, ${numberWord(BOOKLET.sessions)} times a week, for ${numberWord(weeks.length)} weeks.`;
  const scope = `It works on ${joinList(subjects.map((s) => s.prose))}${support && others.length
    ? `, where a little regular practice will help most. ${possessive(capital(first))} teachers will talk through ${joinList(others)} with you.`
    : '.'}${blockCount > 1 ? ` Every ${numberWord(BLOCK_WEEKS)} weeks it moves on to a new area of each subject, starting with the one that needs the most practice.` : ''}`;

  return {
    student_id: clean(student.student_id),
    student_name: name,
    first_name: first,
    grade: clean(student.grade),
    class_name: clean(student.class),
    template: student.template,
    school_name: clean(data.school_name),
    window: clean(data.assessment_window),
    letter_date: clean(data.letter_date),
    contact: [clean(data.contact_name_title), clean(data.contact_details)].filter(Boolean).join(', '),
    meeting_due_by: student.meeting_required ? clean(student.meeting_due_by) : '',
    intro,
    scope,
    results,
    subjects,
    weeks,
    reviewed: subjects.every((s) => s.reviewed),
  };
}

/** "English: Reading" -> "Reading". */
function shortLabel(label) {
  const text = clean(label).split(':').pop().trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : clean(label);
}

function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Gives every student in a prepare() result their booklet, in place: student.booklet (the model, or null) and
 * student.home_plan (for the letter log). Returns { booklets, unreviewed_sets } for the page to report.
 */
export function attachBooklets(result, nwea, rules, plan, audience = 'support', length = 4) {
  const byId = new Map(((nwea && nwea.students) || []).map((s) => [s.id_key, s]));
  const unreviewed = new Set();
  let booklets = 0;
  for (const s of result.students) {
    s.booklet = wantsBooklet(s, audience) ? bookletModel(s, byId.get(idKey(s.student_id)), rules, plan, length) : null;
    s.home_plan = Boolean(s.booklet);
    if (!s.booklet) continue;
    booklets += 1;
    s.booklet.subjects.forEach((sub) => sub.blocks.forEach((block) => { if (!block.reviewed) unreviewed.add(`${sub.label}, ${gradeBand(s.grade)}, ${block.area_code}`); }));
  }
  return { booklets, unreviewed_sets: unreviewed.size };
}

// ---------- Text the PDF's built-in fonts can draw ----------

// The built-in fonts cover Western European text. A few mathematical signs are drawn from the Symbol font
// instead; anything else outside the font is reduced to its base letter or left out.
const SYMBOLS = { '\u2192': '\u00AE', '\u2190': '\u00AC', '\u2264': '\u00A3', '\u2265': '\u00B3', '\u2260': '\u00B9', '\u2248': '\u00BB', '\u03C0': 'p', '\u221A': '\u00D6', '\u221E': '\u00A5' };
// The characters Windows-1252 adds to Latin-1: the euro sign, curly quotes, dashes, the bullet and a few letters.
const CP1252_EXTRA = new Set('\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178'.split(''));
// Letters with no accent to strip: their nearest plain letter.
const PLAIN = { '\u0141': 'L', '\u0142': 'l', '\u0110': 'D', '\u0111': 'd', '\u0131': 'i', '\u0126': 'H', '\u0127': 'h', '\u0166': 'T', '\u0167': 't' };
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function pdfText(value) {
  let text = clean(value);
  if (ARABIC.test(text)) text = text.replace(/\s*\([^()]*[\u0600-\u06FF][^()]*\)/g, '').replace(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+/g, '');
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code <= 0xff || CP1252_EXTRA.has(ch) || SYMBOLS[ch]) out += ch;
    else if (ch === '\u2212') out += '-';
    else if (PLAIN[ch]) out += PLAIN[ch];
    else out += ch.normalize('NFKD').replace(/[^\u0000-\u00ff]/g, '');
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}

// ---------- Drawing ----------

const PAGE = { w: 210, h: 297, left: 17, right: 17, top: 23, bottom: 19 };
const INK = '1B2433';
const SOFT = '566173';
const RULE = 'D5DAE3';
const PT = 0.3528; // millimetres in a point
const LEADING = 1.4;

function rgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A colour mixed with white: tint('2B5C8A', 0.9) is 90 percent white. */
export function tint(hex, white) {
  const mix = (c) => Math.round(c + (255 - c) * white);
  return rgb(hex).map((c) => mix(c).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** White or dark text, whichever reads on the colour. */
export function inkOn(hex) {
  const [r, g, b] = rgb(hex).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? INK : 'FFFFFF';
}

/**
 * A cursor over the pages of one PDF: wraps and draws text and breaks pages. How each paragraph wraps is
 * remembered across documents, because the same activities are drawn for many children.
 */
const WRAPPED = new Map();
const WRAPPED_LIMIT = 30000;

class Pen {
  constructor(doc, theme) {
    this.doc = doc;
    this.theme = theme;
    this.x = PAGE.left;
    this.y = PAGE.top;
    this.width = PAGE.w - PAGE.left - PAGE.right;
    if (WRAPPED.size > WRAPPED_LIMIT) WRAPPED.clear();
    this.cache = WRAPPED;
  }

  fill(hex) { this.doc.setFillColor(...rgb(hex)); }
  stroke(hex, width = 0.25) { this.doc.setDrawColor(...rgb(hex)); this.doc.setLineWidth(width); }
  font(style, size, hex = INK) {
    this.doc.setFont(style === 'sym' ? 'symbol' : 'helvetica', style === 'sym' ? 'normal' : style);
    this.doc.setFontSize(size);
    this.doc.setTextColor(...rgb(hex));
  }

  /** The width of text as it is drawn. jsPDF draws without kerning, so it is measured without it. */
  measure(text, style, size) {
    this.font(style, size);
    return (this.doc.getStringUnitWidth(text, { doKerning: false }) * size) / this.doc.internal.scaleFactor;
  }

  get page() { return this.doc.getCurrentPageInfo().pageNumber; }
  get room() { return PAGE.h - PAGE.bottom - this.y; }
  get full() { return PAGE.h - PAGE.top - PAGE.bottom; }
  newPage() { this.doc.addPage(); this.y = PAGE.top; }
  /** Start a new page unless `height` millimetres still fit. */
  need(height) { if (this.room < height) this.newPage(); }

  /**
   * Wraps text to a width. Returns lines of runs: [{ text, style, w, x }]. Words in the same font are joined
   * into one run; a sign from the Symbol font is a run of its own.
   */
  wrap(text, size, width, style = 'normal') {
    const key = `${size}|${style}|${width.toFixed(1)}|${text}`;
    const held = this.cache.get(key);
    if (held) return held;
    const space = this.measure(' ', style, size);
    const lines = [];
    for (const paragraph of pdfText(text).split(/\n/)) {
      let line = [];
      let used = 0;
      for (const word of paragraph.split(' ')) {
        if (!word) continue;
        const runs = [];
        let plain = '';
        for (const ch of word) {
          if (SYMBOLS[ch]) {
            if (plain) { runs.push({ text: plain, style }); plain = ''; }
            runs.push({ text: SYMBOLS[ch], style: 'sym' });
          } else plain += ch;
        }
        if (plain) runs.push({ text: plain, style });
        for (const r of runs) r.w = this.measure(r.text, r.style, size);
        const w = runs.reduce((sum, r) => sum + r.w, 0);
        if (line.length && used + space + w > width) { lines.push(line); line = []; used = 0; }
        let gap = line.length ? space : 0;
        for (const r of runs) {
          const last = line[line.length - 1];
          if (last && last.style === r.style && r.style !== 'sym' && Math.abs(last.x + last.w + gap - (used + gap)) < 1e-6) {
            last.text += (gap ? ' ' : '') + r.text;
            last.w += gap + r.w;
          } else line.push({ text: r.text, style: r.style, w: r.w, x: used + gap });
          used += gap + r.w;
          gap = 0;
        }
      }
      lines.push(line);
    }
    while (lines.length > 1 && !lines[lines.length - 1].length) lines.pop();
    this.cache.set(key, lines);
    return lines;
  }

  lineHeight(size) { return size * PT * LEADING; }
  heightOf(text, size, width, style = 'normal') { return this.wrap(text, size, width, style).length * this.lineHeight(size); }

  /** Draws wrapped lines at (x, y) without moving the cursor or breaking the page. Returns the height drawn. */
  drawLines(lines, x, y, size, hex = INK, align = 'left', width = 0) {
    const lh = this.lineHeight(size);
    lines.forEach((line, i) => {
      const lineWidth = line.length ? line[line.length - 1].x + line[line.length - 1].w : 0;
      const shift = align === 'center' ? (width - lineWidth) / 2 : align === 'right' ? width - lineWidth : 0;
      for (const run of line) {
        this.font(run.style, size, hex);
        this.doc.text(run.text, x + shift + run.x, y + i * lh + size * PT * 0.82);
      }
    });
    return lines.length * lh;
  }

  /** Text at a point (labels, numbers), wrapped to `width` when one is given. Returns its height. */
  label(text, x, y, size, style = 'normal', hex = INK, align = 'left', width = 0) {
    return this.drawLines(this.wrap(text, size, width || 500, style), x, y, size, hex, align, width);
  }

  /** A paragraph in the flow: wraps, breaks the page between lines, moves the cursor. */
  para(text, { size = 10.5, style = 'normal', color = INK, x = this.x, width = this.width - (x - this.x), after = 2.2 } = {}) {
    const lh = this.lineHeight(size);
    for (const line of this.wrap(text, size, width, style)) {
      this.need(lh);
      this.drawLines([line], x, this.y, size, color);
      this.y += lh;
    }
    this.y += after;
  }

  box(x, y, w, h, fillHex, radius = 2, strokeHex = null) {
    if (fillHex) this.fill(fillHex);
    if (strokeHex) this.stroke(strokeHex, 0.25);
    this.doc.roundedRect(x, y, w, h, radius, radius, fillHex && strokeHex ? 'FD' : fillHex ? 'F' : 'S');
  }

  /** A rounded label with its text centred. Returns its width. */
  pill(text, x, y, size, fillHex, textHex, padX = 2.4) {
    const w = this.measure(pdfText(text), 'bold', size) + padX * 2;
    const h = size * PT * 1.7;
    this.box(x, y, w, h, fillHex, h / 2);
    this.font('bold', size, textHex);
    this.doc.text(pdfText(text), x + padX, y + h / 2 + size * PT * 0.34);
    return w;
  }
}

function drawLogo(pen, x, y, maxW, maxH) {
  const logo = pen.theme.logo;
  if (!logo || !logo.data || !logo.width || !logo.height) return 0;
  const scale = Math.min(maxW / logo.width, maxH / logo.height);
  pen.doc.addImage(logo.data, logo.format || 'PNG', x, y + (maxH - logo.height * scale) / 2, logo.width * scale, logo.height * scale, 'school-logo', 'FAST');
  return logo.width * scale;
}

function cover(pen, model) {
  const { doc, theme } = pen;
  const band = 70;
  // The school at the top: its logo, or its name when there is no logo.
  if (!drawLogo(pen, PAGE.left, 16, 70, 20)) pen.label(model.school_name, PAGE.left, 20, 13, 'bold', theme.primary);
  pen.label('Home learning booklet', PAGE.left, 60, 30, 'bold', theme.primary);
  const total = model.weeks.length;
  pen.label(`${capital(numberWord(total))} weeks of short activities for`, PAGE.left, 78, 13, 'normal', SOFT);
  const nameHeight = pen.drawLines(pen.wrap(model.student_name, 25, pen.width, 'bold'), PAGE.left, 87, 25, INK);
  const where = [model.grade ? `Grade ${model.grade}` : '', model.class_name ? `class ${model.class_name}` : ''].filter(Boolean).join(', ');
  if (where) pen.label(where, PAGE.left, 89 + nameHeight, 13, 'normal', SOFT);

  // The path from now to the goal, with a stop for each week.
  const start = [PAGE.left + 16, 205];
  const c1 = [PAGE.left + 70, 212];
  const c2 = [PAGE.left + 86, 148];
  const end = [PAGE.w - PAGE.right - 18, 142];
  pen.stroke(tint(theme.primary, 0.5), 0.9);
  doc.setLineDashPattern([0.2, 2.6], 0);
  doc.setLineCap('round');
  doc.lines([[c1[0] - start[0], c1[1] - start[1], c2[0] - start[0], c2[1] - start[1], end[0] - start[0], end[1] - start[1]]], start[0], start[1], [1, 1], 'S');
  doc.setLineDashPattern([], 0);
  doc.setLineCap('butt');
  const at = (t) => [0, 1].map((i) => ((1 - t) ** 3) * start[i] + 3 * ((1 - t) ** 2) * t * c1[i] + 3 * (1 - t) * t * t * c2[i] + (t ** 3) * end[i]);
  // A longer booklet has a smaller stop for each week, with no room for a label under it. The small stops are
  // spread a little further from "Now", which they would otherwise touch.
  const small = total > BOOKLET.weeks;
  for (let w = 1; w <= total; w += 1) {
    const [px, py] = at(small ? 0.1 + ((w - 1) * 0.81) / (total - 1) : w / (total + 1));
    pen.fill('FFFFFF');
    pen.stroke(theme.primary, small ? 0.45 : 0.6);
    doc.circle(px, py, small ? 3.4 : 4.8, 'FD');
    if (small) pen.label(String(w), px - 3.4, py - 1.6, 7.5, 'bold', theme.primary, 'center', 6.8);
    else {
      pen.label(String(w), px - 4.8, py - 2.1, 10, 'bold', theme.primary, 'center', 9.6);
      pen.label(`Week ${w}`, px - 12, py + 6.4, 8, 'normal', SOFT, 'center', 24);
    }
  }
  pen.fill(tint(theme.primary, 0.86));
  doc.circle(start[0], start[1], 8.5, 'F');
  pen.label('Now', start[0] - 8.5, start[1] - 2.2, 10.5, 'bold', theme.primary, 'center', 17);
  pen.fill(theme.accent);
  doc.circle(end[0], end[1], 10.5, 'F');
  pen.label('Goal', end[0] - 10.5, end[1] - 2.5, 12, 'bold', inkOn(theme.accent), 'center', 21);

  // The foot of the cover: what the booklet is based on and who it is from.
  pen.box(0, PAGE.h - band, PAGE.w, band, theme.primary, 0);
  const on = inkOn(theme.primary);
  let y = PAGE.h - band + 14;
  y += pen.drawLines(pen.wrap(`Based on ${possessive(model.first_name)} NWEA MAP Growth results${model.window ? `, ${model.window}` : ''}`, 12.5, pen.width, 'bold'), PAGE.left, y, 12.5, on) + 3;
  y += pen.drawLines(pen.wrap(`A plan for home that goes from where ${model.first_name} is now to the next growth goal, one short session at a time.`, 10.5, pen.width - 30), PAGE.left, y, 10.5, on) + 9;
  pen.label([model.school_name, model.letter_date].filter(Boolean).join(', '), PAGE.left, y, 9.5, 'normal', on);
}

function heading(pen, text, sub = '') {
  pen.need(30);
  pen.y += pen.drawLines(pen.wrap(text, 19, pen.width, 'bold'), pen.x, pen.y, 19, pen.theme.primary) + 1.5;
  pen.stroke(pen.theme.accent, 0.9);
  pen.doc.line(pen.x, pen.y + 0.5, pen.x + 22, pen.y + 0.5);
  pen.y += 5;
  if (sub) pen.para(sub, { size: 10.5, color: SOFT, after: 4.5 });
  else pen.y += 1.5;
}

function subheading(pen, text, keepWith = 14) {
  pen.need(keepWith);
  pen.y += 1;
  pen.y += pen.drawLines(pen.wrap(text, 12.5, pen.width, 'bold'), pen.x, pen.y, 12.5, INK) + 2;
}

function resultsPage(pen, model) {
  const { theme } = pen;
  heading(pen, `Where ${model.first_name} is now, and the goal`);
  pen.para(model.intro, { size: 10.5 });
  pen.para(model.scope, { size: 10.5, after: 4.5 });

  // The results: one row for each subject tested.
  const cols = [0, 54, 80, 124];
  const headH = 8;
  const rowH = 12.4;
  pen.box(pen.x, pen.y, pen.width, headH, theme.primary, 1.5);
  const on = inkOn(theme.primary);
  ['Subject', 'School mark', 'MAP Growth result', 'Score now, and the goal'].forEach((t, i) => pen.label(t, pen.x + cols[i] + 3, pen.y + 2.3, 9, 'bold', on));
  pen.y += headH;
  model.results.forEach((r, i) => {
    if (i % 2) pen.box(pen.x, pen.y, pen.width, rowH, tint(theme.primary, 0.94), 0);
    const top = pen.y + 2.2;
    pen.label(r.label, pen.x + cols[0] + 3, top, 10.5, 'bold');
    if (r.in_booklet) pen.label('In this booklet', pen.x + cols[0] + 3, top + 5, 8, 'normal', theme.primary);
    pen.label(r.mark, pen.x + cols[1] + 3, top + 1.2, 10.5);
    pen.label(r.percentile_text ? `${r.percentile_text}${r.percentile !== null ? ' percentile' : ''}` : '', pen.x + cols[2] + 3, top, 10.5, 'bold');
    const level = theme.levels[r.level];
    if (level) pen.pill(r.level, pen.x + cols[2] + 3, top + 4.7, 7.5, level[0], level[1], 2);
    if (r.rit !== null) {
      const x = pen.x + cols[3] + 3;
      pen.label(`RIT ${r.rit}`, x, top, 10.5, 'bold');
      if (r.goal) {
        if (r.goal.growth > 0) {
          const w = pen.measure(`RIT ${r.rit}`, 'bold', 10.5);
          pen.font('sym', 10.5, SOFT);
          pen.doc.text(SYMBOLS['\u2192'], x + w + 1.6, top + 10.5 * PT * 0.82);
          pen.label(`RIT ${r.goal.rit}`, x + w + 6.8, top, 10.5, 'bold', theme.primary);
        }
        const by = r.goal.by ? ` by ${r.goal.by}` : '';
        pen.label(r.goal.growth > 0 ? `${r.goal.growth} ${r.goal.growth === 1 ? 'point' : 'points'} of growth${by}` : `Stay at or above this${by}`, x, top + 5, 8, 'normal', SOFT);
      } else pen.label('Growth goal agreed with the teacher', x, top + 5, 8, 'normal', SOFT);
    }
    pen.y += rowH;
  });
  pen.stroke(RULE, 0.25);
  pen.doc.line(pen.x, pen.y, pen.x + pen.width, pen.y);
  pen.y += 5.5;

  // Where each subject starts and what is already strong: side by side when there is more than one.
  subheading(pen, 'Where to start');
  const perRow = model.subjects.length > 1 ? 2 : 1;
  const gap = 4;
  const cardW = (pen.width - gap * (perRow - 1)) / perRow;
  const keyW = 27;
  const rowsOf = (s) => [
    ['Start with', s.start_with],
    ...s.blocks.slice(1).map((block) => [`Weeks ${block.from} to ${block.to}`, block.start_with]),
    s.strongest ? ['Already strong', s.strongest] : null,
  ].filter(Boolean);
  const hasPath = (s) => s.rit !== null && s.goal && s.goal.growth > 0;
  const heightOfCard = (s) => 9.5 + rowsOf(s).reduce((sum, [, t]) => sum + pen.heightOf(t, 10, cardW - 9 - keyW) + 1.2, 0) + (hasPath(s) ? 12.5 : 0) + 2.5;
  for (let i = 0; i < model.subjects.length; i += perRow) {
    const group = model.subjects.slice(i, i + perRow);
    const h = Math.max(...group.map(heightOfCard));
    pen.need(h + 3);
    group.forEach((s, j) => {
      const x = pen.x + j * (cardW + gap);
      pen.box(x, pen.y, cardW, h, tint(theme.primary, 0.94), 2);
      pen.box(x, pen.y, 1.6, h, theme.accent, 0.8);
      pen.label(s.label, x + 6, pen.y + 3.2, 11, 'bold', theme.primary);
      let y = pen.y + 9.5;
      for (const [k, t] of rowsOf(s)) {
        pen.label(k, x + 6, y, 10, 'bold', SOFT);
        y += pen.drawLines(pen.wrap(t, 10, cardW - 9 - keyW), x + 6 + keyW, y, 10) + 1.2;
      }
      if (hasPath(s)) {
        // The path in this subject: the score now, the growth to make, the goal.
        const from = x + 8;
        const to = x + cardW - 8;
        const line = pen.y + h - 9.5;
        pen.stroke(tint(theme.primary, 0.45), 0.7);
        pen.doc.line(from, line, to, line);
        pen.fill(theme.primary);
        pen.doc.circle(from, line, 1.7, 'F');
        pen.fill(theme.accent);
        pen.doc.circle(to, line, 2.3, 'F');
        pen.label(`Now: RIT ${s.rit}`, from - 2, line + 3, 8.5, 'bold', INK);
        pen.label(`Goal: RIT ${s.goal.rit}${s.goal.by ? ` by ${s.goal.by}` : ''}`, x, line + 3, 8.5, 'bold', INK, 'right', cardW - 6);
        const grow = `${s.goal.growth} ${s.goal.growth === 1 ? 'point' : 'points'} to grow`;
        const w = pen.measure(grow, 'normal', 8) + 4;
        pen.box((from + to) / 2 - w / 2, line - 2.3, w, 4.6, tint(theme.primary, 0.94), 0);
        pen.label(grow, (from + to) / 2 - w / 2, line - 1.6, 8, 'normal', SOFT, 'center', w);
      }
    });
    pen.y += h + 3;
  }
  pen.y += 2;

  subheading(pen, 'What the numbers mean', 30);
  const notes = [
    ['Percentile', `how ${possessive(model.first_name)} score compares with other students in the same grade who took the same test. The 50th percentile is the middle.`],
    ['RIT score', `what ${model.first_name} knows and is ready to learn next. It is not a mark out of 100. It rises as your child learns, from one test to the next.`],
    ['The goal', `the score NWEA projects for a student who starts where ${model.first_name} is now. Reaching it means your child has made the growth expected in that time.`],
  ];
  for (const [k, t] of notes) {
    const h = pen.heightOf(t, 9.5, pen.width - 26);
    pen.need(h + 1.5);
    pen.label(k, pen.x, pen.y, 9.5, 'bold');
    pen.drawLines(pen.wrap(t, 9.5, pen.width - 26), pen.x + 26, pen.y, 9.5, SOFT);
    pen.y += h + 1.5;
  }
}

function glancePage(pen, model) {
  const { theme, doc } = pen;
  heading(pen, `The ${numberWord(model.weeks.length)} weeks at a glance`,
    `${capital(numberWord(BOOKLET.sessions))} short sessions a week, about ${BOOKLET.minutes} minutes each. Choose days that suit your family and tick each one off here.`);
  const several = model.subjects.length > 1;
  const labelW = 22;
  const tagW = several ? 33 : 0;
  const textX = pen.x + labelW + 11 + tagW;
  const textW = pen.width - labelW - 14 - tagW;
  for (const week of model.weeks) {
    blockOpening(pen, model, week, 34);
    const rows = [...week.sessions.map((s) => ({ tag: several ? s.subject : '', text: s.title })),
      ...(week.check_text ? [{ tag: '', text: week.check_text, wide: true }] : [])];
    const widthOf = (r) => (r.wide ? textW + tagW : textW);
    const heights = rows.map((r) => Math.max(6.4, pen.heightOf(r.text, 10, widthOf(r)) + 1.8));
    const h = heights.reduce((a, b) => a + b, 0) + 4.5;
    pen.need(h + 3);
    pen.box(pen.x, pen.y, pen.width, h, null, 2, RULE);
    pen.box(pen.x, pen.y, labelW, h, tint(theme.primary, 0.9), 2);
    pen.label(`Week ${week.n}`, pen.x, pen.y + h / 2 - 2.4, 11, 'bold', theme.primary, 'center', labelW);
    let y = pen.y + 2.6;
    rows.forEach((r, i) => {
      pen.stroke(theme.primary, 0.35);
      pen.fill('FFFFFF');
      doc.circle(pen.x + labelW + 6, y + 2.5, 1.9, 'FD');
      if (r.tag) pen.label(r.tag, textX - tagW, y + 0.3, 10, 'bold', theme.primary);
      pen.drawLines(pen.wrap(r.text, 10, widthOf(r)), r.wide ? textX - tagW : textX, y + 0.3, 10, r.wide ? SOFT : INK);
      y += heights[i];
    });
    pen.y += h + 3;
  }
  pen.y += 4;
  subheading(pen, 'Making it work at home', 40);
  [
    'Little and often works best. Stop while it is still going well.',
    'Use the language you speak at home. The thinking matters more than the language it is done in.',
    'Praise the effort and the method, not only the right answer.',
    'Ask "how did you get that?" before you correct a mistake. Mistakes show what to practise next.',
    'Too hard? Use smaller numbers or read the text together. Too easy? Try the "Go further" idea.',
  ].forEach((tip) => bullet(pen, tip));
}

function bullet(pen, text, size = 10.5) {
  const h = pen.heightOf(text, size, pen.width - 6);
  pen.need(h + 1);
  pen.fill(pen.theme.accent);
  pen.doc.circle(pen.x + 1.4, pen.y + size * PT * 0.62, 0.9, 'F');
  pen.drawLines(pen.wrap(text, size, pen.width - 6), pen.x + 6, pen.y, size);
  pen.y += h + 1.5;
}

/** Where a block's practice questions are looked up: by subject and block. */
const blockKey = (subject, block) => `${subject}#${block}`;

/**
 * In a booklet of more than four weeks, the first week of each block is introduced: which weeks these are and
 * the area each subject works on in them. `keep` is the room to keep below it, so it is never left alone at the
 * foot of a page.
 */
function blockOpening(pen, model, week, keep) {
  if (model.weeks.length <= BLOCK_WEEKS || (week.n - 1) % BLOCK_WEEKS) return;
  const several = model.subjects.length > 1;
  const areas = model.subjects.map((subject) => {
    const area = lowerFirst(subject.blocks[week.block - 1].start_with);
    return several ? `${subject.short}: ${area}` : capital(area);
  }).join('. ');
  pen.need(9 + pen.heightOf(areas, 10, pen.width) + 3 + keep);
  pen.y += week.block > 1 ? 3 : 0;
  subheading(pen, `Weeks ${week.n} to ${week.n + BLOCK_WEEKS - 1}`, 0);
  pen.para(`${areas}.`, { size: 10, color: SOFT, after: 3 });
}

function weekBlock(pen, model, week, refs) {
  const { theme } = pen;
  const several = model.subjects.length > 1;
  const inner = pen.width - 14;
  const sessionHeight = (s) => 6.4 + pen.heightOf(s.text, 10.5, inner) + (s.further ? pen.heightOf(`Go further: ${s.further}`, 10, inner, 'italic') + 1.4 : 0) + 4;
  const checkH = week.check_text ? pen.heightOf(week.check_text, 10, inner - 8, 'bold') + pen.lineHeight(9) + 5.5 : 0;
  // A week's heading is never left alone at the foot of a page: its first activity comes with it.
  blockOpening(pen, model, week, 13 + Math.min(sessionHeight(week.sessions[0]), 46));
  pen.need(13 + Math.min(sessionHeight(week.sessions[0]), 46));

  pen.box(pen.x, pen.y, pen.width, 9.5, theme.primary, 2);
  const on = inkOn(theme.primary);
  pen.label(`Week ${week.n}`, pen.x + 4, pen.y + 2.6, 12, 'bold', on);
  pen.label(week.theme, pen.x, pen.y + 3, 10, 'normal', on, 'right', pen.width - 4);
  pen.y += 13;

  week.sessions.forEach((s, i) => {
    pen.need(Math.min(sessionHeight(s), 46));
    const top = pen.y;
    pen.fill(tint(theme.primary, 0.88));
    pen.doc.circle(pen.x + 4, top + 3.2, 3.6, 'F');
    pen.label(String(i + 1), pen.x + 0.4, top + 1.3, 10, 'bold', theme.primary, 'center', 7.2);
    pen.label(s.title, pen.x + 14, top + 0.6, 11.5, 'bold');
    if (several && pen.measure(pdfText(s.title), 'bold', 11.5) + 40 < inner) pen.label(s.subject, pen.x, top + 1.2, 8.5, 'bold', theme.primary, 'right', pen.width);
    pen.y = top + 6.4;
    pen.para(s.text, { x: pen.x + 14, width: inner, size: 10.5, after: s.further ? 1.4 : 4 });
    if (s.further) pen.para(`Go further: ${s.further}`, { x: pen.x + 14, width: inner, size: 10, color: SOFT, style: 'italic', after: 4 });
  });

  if (week.check_text) {
    pen.need(checkH + 2);
    pen.box(pen.x + 14, pen.y, inner, checkH, tint(theme.accent, 0.88), 2);
    const h = pen.drawLines(pen.wrap(week.check_text, 10, inner - 8, 'bold'), pen.x + 18, pen.y + 2.6, 10);
    // Where the questions and answers are is only known once those pages are drawn, so it is written in afterwards.
    refs.push({ page: pen.page, x: pen.x + 18, y: pen.y + 2.6 + h + 0.4, keys: week.checks.map((c) => blockKey(c.key, c.block)) });
    pen.y += checkH + 6;
  }
}

function reflection(pen, model) {
  const { theme } = pen;
  const next = model.subjects.map((s) => s.goal && s.goal.by).find(Boolean);
  const close = [
    next ? `The MAP Growth test in ${next} will show how far ${model.first_name} has moved towards the goal.` : '',
    model.meeting_due_by ? `Please bring this booklet to your meeting with the school, by ${model.meeting_due_by}.` : `Share this page with ${possessive(model.first_name)} class teacher.`,
  ].filter(Boolean).join(' ');
  const closeH = pen.heightOf(close, 10, pen.width - 10);
  const h = 12.5 + 2 * 21.5 + closeH + 4;
  pen.need(h + 4);
  pen.box(pen.x, pen.y, pen.width, h, null, 2, theme.primary);
  pen.label(`After ${numberWord(model.weeks.length)} weeks`, pen.x + 5, pen.y + 4, 12.5, 'bold', theme.primary);
  let y = pen.y + 12.5;
  for (const prompt of [`Something ${model.first_name} can do now that was hard before`, 'Something we would like more help with']) {
    pen.label(prompt, pen.x + 5, y, 10, 'bold');
    pen.stroke(RULE, 0.25);
    for (let i = 1; i <= 2; i += 1) pen.doc.line(pen.x + 5, y + 5 + i * 6.2, pen.x + pen.width - 5, y + 5 + i * 6.2);
    y += 21.5;
  }
  pen.drawLines(pen.wrap(close, 10, pen.width - 10), pen.x + 5, y, 10, SOFT);
  pen.y += h + 5;

  // The practice questions start on a new page, so what is left of this one is ruled for the family's own notes.
  if (pen.room >= 48) {
    pen.y += 4;
    subheading(pen, model.meeting_due_by ? 'Notes and questions for the meeting' : 'Notes');
    pen.stroke(RULE, 0.25);
    for (let line = pen.y + 8; line <= PAGE.h - PAGE.bottom - 2; line += 9) pen.doc.line(pen.x, line, pen.x + pen.width, line);
    pen.y = PAGE.h - PAGE.bottom;
  }
}

function practiceSection(pen, model, subject, block, pages) {
  const { theme } = pen;
  const blocks = subject.blocks.length > 1;
  // A new set of questions starts a new page unless a good part of this one is still free.
  if (pen.room < pen.full * 0.45) pen.newPage();
  else pen.y += 6;
  pages[blockKey(subject.key, block.n)] = pen.page;
  heading(pen, `Practice questions: ${subject.prose}${blocks ? `, weeks ${block.from} to ${block.to}` : ''}`,
    `${blocks && block.focus_label ? `${block.start_with}. ` : ''}${block.questions.length} questions at Grade ${model.grade} level. Each week's quick check uses a few of them. Let ${model.first_name} read each one twice before answering.`);

  // A worked example to do together first.
  const ex = block.example;
  if (ex && ex.question) {
    const inner = pen.width - 10;
    const steps = ex.steps.map((s, i) => `${i + 1}. ${s}`);
    const h = 9 + pen.heightOf(ex.question, 10.5, inner) + 2 + steps.reduce((sum, s) => sum + pen.heightOf(s, 10, inner) + 0.8, 0) + 2 + pen.heightOf(`Answer: ${ex.answer}`, 10.5, inner, 'bold') + 4;
    pen.need(Math.min(h, 120));
    const top = pen.y;
    pen.box(pen.x, top, pen.width, h, tint(theme.primary, 0.94), 2);
    pen.label('Work through this one together', pen.x + 5, top + 3.4, 10.5, 'bold', theme.primary);
    let y = top + 9;
    y += pen.drawLines(pen.wrap(ex.question, 10.5, inner), pen.x + 5, y, 10.5) + 2;
    for (const s of steps) y += pen.drawLines(pen.wrap(s, 10, inner), pen.x + 5, y, 10, SOFT) + 0.8;
    pen.drawLines(pen.wrap(`Answer: ${ex.answer}`, 10.5, inner, 'bold'), pen.x + 5, y + 2, 10.5);
    pen.y = top + h + 6;
  }

  for (const passage of block.passages) {
    subheading(pen, passage.title, 24);
    for (const paragraph of passage.paragraphs) pen.para(paragraph, { size: 10.5, after: 2.4 });
    pen.y += 2;
  }

  for (const q of block.questions) {
    const inner = pen.width - 9;
    const optionH = q.options.reduce((sum, o) => sum + pen.heightOf(o.text, 10.5, inner - 9) + 0.8, 0);
    const h = pen.heightOf(q.q, 10.5, inner) + 1.5 + (q.options.length ? optionH + 2.7 : 12.5);
    pen.need(Math.min(h, 90));
    pen.label(`${q.n}.`, pen.x, pen.y, 10.5, 'bold', theme.primary);
    pen.para(q.q, { x: pen.x + 9, width: inner, size: 10.5, after: 1.5 });
    if (q.options.length) {
      for (const o of q.options) {
        const oh = pen.heightOf(o.text, 10.5, inner - 9);
        pen.need(oh);
        pen.label(o.letter, pen.x + 11, pen.y, 10.5, 'bold', SOFT);
        pen.drawLines(pen.wrap(o.text, 10.5, inner - 9), pen.x + 18, pen.y, 10.5);
        pen.y += oh + 0.8;
      }
      pen.y += 2.7;
    } else {
      pen.need(12.5);
      pen.stroke(RULE, 0.25);
      pen.doc.line(pen.x + 9, pen.y + 6, pen.x + pen.width, pen.y + 6);
      pen.y += 12.5;
    }
  }
}

/** A booklet's sets of practice questions in the order they are used: block by block, and within a block by subject. */
function practiceSets(model) {
  const count = model.subjects.length ? model.subjects[0].blocks.length : 0;
  return Array.from({ length: count }, (_, b) => model.subjects.map((subject) => ({ subject, block: subject.blocks[b] })))
    .flat()
    .filter((entry) => entry.block.questions.length);
}

function answersPage(pen, model) {
  pen.newPage();
  const page = pen.page;
  heading(pen, 'Answers, for the adult', 'Check the answers together after each quick check. Where an answer is wrong, the note shows the step to look at again.');
  const sets = practiceSets(model).filter((entry) => entry.block.answers.length);
  for (const { subject, block } of sets) {
    if (sets.length > 1) subheading(pen, subject.blocks.length > 1 ? `${subject.label}, weeks ${block.from} to ${block.to}` : subject.label, 20);
    for (const a of block.answers) {
      const h = pen.heightOf(a.text, 10, pen.width - 9);
      pen.need(h + 1);
      pen.label(`${a.n}.`, pen.x, pen.y, 10, 'bold', pen.theme.primary);
      pen.drawLines(pen.wrap(a.text, 10, pen.width - 9), pen.x + 9, pen.y, 10);
      pen.y += h + 1.6;
    }
    pen.y += 3;
  }
  return page;
}

/** A lined page that brings a booklet to an even number of pages, so the next child's cover starts a new sheet. */
function notesPage(pen) {
  pen.newPage();
  heading(pen, 'Notes');
  pen.stroke(RULE, 0.25);
  for (let y = pen.y + 6; y < PAGE.h - PAGE.bottom - 4; y += 9) pen.doc.line(pen.x, y, pen.x + pen.width, y);
}

/** A new part of the booklet: a new page, unless the one just started is still mostly empty. */
function section(pen) {
  if (pen.y > PAGE.top + pen.full * 0.3) pen.newPage();
  else pen.y += 8;
}

/** Draws one booklet at the end of the document. Returns the number of pages it took. */
function drawBooklet(pen, model, firstInDocument, duplex) {
  const { doc, theme } = pen;
  if (!firstInDocument) pen.newPage();
  const start = pen.page;
  cover(pen, model);
  pen.newPage();
  resultsPage(pen, model);
  section(pen);
  glancePage(pen, model);
  section(pen);
  heading(pen, 'Week by week');
  const refs = [];
  for (const week of model.weeks) weekBlock(pen, model, week, refs);
  reflection(pen, model);

  const practicePages = {};
  const sets = practiceSets(model);
  if (sets.length) pen.newPage();
  sets.forEach((entry, i) => {
    if (i === 0) pen.y = PAGE.top - 6; // practiceSection adds the space a section needs above it
    practiceSection(pen, model, entry.subject, entry.block, practicePages);
  });
  const answers = sets.some((entry) => entry.block.answers.length) ? answersPage(pen, model) : 0;
  if (duplex && (pen.page - start + 1) % 2) notesPage(pen);
  const end = pen.page;
  const count = end - start + 1;

  // Now that every page exists: where the quick checks' questions are, then the running head and foot.
  for (const ref of refs) {
    const found = [...new Set(ref.keys.map((k) => practicePages[k]).filter(Boolean))].map((p) => p - start + 1);
    if (!found.length) continue;
    doc.setPage(ref.page);
    const where = found.length === 1 ? `The questions are on page ${found[0]}` : `The questions start on pages ${joinList(found.map(String))}`;
    pen.label(`${where}${answers ? `, and the answers ${sets.length > model.subjects.length ? 'from' : 'on'} page ${answers - start + 1}` : ''}.`, ref.x, ref.y, 9, 'normal', SOFT);
  }
  for (let p = start + 1; p <= end; p += 1) {
    doc.setPage(p);
    pen.label('Home learning booklet', PAGE.left, 11, 8.5, 'bold', theme.primary);
    pen.label(model.student_name, PAGE.left, 11, 8.5, 'normal', SOFT, 'right', pen.width);
    pen.stroke(tint(theme.primary, 0.6), 0.3);
    doc.line(PAGE.left, 16, PAGE.w - PAGE.right, 16);
    pen.label(model.school_name, PAGE.left, PAGE.h - 12, 8.5, 'normal', SOFT);
    pen.label(`Page ${p - start + 1} of ${count}`, PAGE.left, PAGE.h - 12, 8.5, 'normal', SOFT, 'right', pen.width);
  }
  doc.setPage(end);
  return count;
}

/**
 * Draws booklets into one PDF, in the order given.
 *   JsPDF     the jsPDF constructor
 *   models    booklets from bookletModel()
 *   theme     DEFAULT_THEME, or a school's own colours and logo
 *   options   { duplex: bring each booklet to an even number of pages, for printing on both sides; title;
 *               onProgress(done, total); pause() }
 * Returns { file: Uint8Array, pages, booklets }.
 */
export async function buildBooklets(JsPDF, models, theme = DEFAULT_THEME, options = {}) {
  if (!models.length) throw new Error('No booklets to make');
  const doc = new JsPDF({ unit: 'mm', format: 'a4', compress: true });
  const used = { ...DEFAULT_THEME, ...theme, levels: { ...DEFAULT_THEME.levels, ...((theme && theme.levels) || {}) } };
  used.primary = used.primary.replace('#', '').toUpperCase();
  used.accent = used.accent.replace('#', '').toUpperCase();
  const pen = new Pen(doc, used);
  doc.setProperties({
    title: options.title || (models.length === 1 ? `Home learning booklet: ${models[0].student_name}` : 'Home learning booklets'),
    author: models[0].school_name || '',
    subject: 'Home learning booklet',
  });
  let last = Date.now();
  for (let i = 0; i < models.length; i += 1) {
    drawBooklet(pen, models[i], i === 0, Boolean(options.duplex) && models.length > 1);
    if (options.pause && Date.now() - last > 40) {
      if (options.onProgress) options.onProgress(i + 1, models.length);
      await options.pause();
      last = Date.now();
    }
  }
  if (options.onProgress) options.onProgress(models.length, models.length);
  return { file: new Uint8Array(doc.output('arraybuffer')), pages: doc.getNumberOfPages(), booklets: models.length };
}

export function bookletFileName(model) {
  const safe = (v, fallback) => clean(v).normalize('NFC').replace(/[^\p{L}\p{M}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || fallback;
  return `${safe(model.student_id, 'No ID')}_${safe(model.student_name, 'No name')}_Home_learning_booklet.pdf`;
}
