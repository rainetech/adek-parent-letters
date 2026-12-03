// A school's own look: its colours in place of the default blue and orange, and its logo at the head of every
// letter and on the cover of every booklet. The Word templates are recoloured and given the logo here, in the
// browser, just before the letters are made. Nothing here is tied to the page.

import { DEFAULT_THEME, tint } from './booklet.js';

export const DEFAULT_BRAND = { primary: '2B5C8A', accent: 'E07B1A', logo: null };

/** A few starting points, so a school does not have to know its colour codes. */
export const BRAND_PRESETS = [
  { name: 'Harbour blue', primary: '2B5C8A', accent: 'E07B1A' },
  { name: 'Forest', primary: '1F6B4F', accent: 'C98A1B' },
  { name: 'Burgundy', primary: '7A1F3D', accent: '2F6F8F' },
  { name: 'Royal purple', primary: '4B3B8F', accent: 'D0672A' },
  { name: 'Teal', primary: '0B6E6E', accent: 'A8324E' },
  { name: 'Charcoal', primary: '2F3A4A', accent: 'C0392B' },
];

/** "#2b5c8a", "2B5C8A" or "25a" -> "2B5C8A"; anything else -> the fallback. */
export function cleanHex(value, fallback = '') {
  const text = String(value === null || value === undefined ? '' : value).trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(text)) return text.toUpperCase();
  if (/^[0-9a-f]{3}$/i.test(text)) return text.split('').map((c) => c + c).join('').toUpperCase();
  return fallback;
}

const parts = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
const join = (rgb) => rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('').toUpperCase();

/** A colour mixed with black: shade('2B5C8A', 0.25) is a quarter darker. */
export function shade(hex, black) { return join(parts(hex).map((c) => c * (1 - black))); }

function luminance(hex) {
  const [r, g, b] = parts(hex).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** How well white text reads on the colour: 4.5 or more is easy to read. */
export function contrastWithWhite(hex) { return 1.05 / (luminance(hex) + 0.05); }

/** The colour, darkened until white text on it and its own text on white are both easy to read. */
export function readable(hex) {
  let out = hex;
  for (let i = 0; i < 20 && contrastWithWhite(out) < 4.5; i += 1) out = shade(out, 0.08);
  return out;
}

/** A brand with clean values: colours as six-digit codes that text can be read on, and the logo only if it is usable. */
export function normaliseBrand(brand) {
  const b = brand || {};
  const logo = b.logo && b.logo.width > 0 && b.logo.height > 0 && (b.logo.png || b.logo.data) ? b.logo : null;
  return {
    primary: readable(cleanHex(b.primary, DEFAULT_BRAND.primary)),
    accent: cleanHex(b.accent, DEFAULT_BRAND.accent),
    logo,
  };
}

export function isCustomBrand(brand) {
  const b = normaliseBrand(brand);
  return Boolean(b.logo) || b.primary !== DEFAULT_BRAND.primary || b.accent !== DEFAULT_BRAND.accent;
}

/** Each colour the templates are drawn in, and the school's colour that takes its place. */
export function brandColours(brand) {
  const { primary, accent } = normaliseBrand(brand);
  return {
    '2B5C8A': primary, '2E74B5': primary, '0563C1': primary, // bands, table heads, headings, links
    '1F4468': shade(primary, 0.25), '1F4D78': shade(primary, 0.25), // titles
    E07B1A: accent, // accent bars
    B4530B: readable(shade(accent, 0.2)), // accent text
    FDF1E4: tint(accent, 0.9), // accent panel
    EEF3F8: tint(primary, 0.92), F4F7FA: tint(primary, 0.95), // light panels
    D6DFE9: tint(primary, 0.78), // rules
  };
}

const EMU_PER_CM = 360000;
const LOGO_MAX = { width: 5.4 * EMU_PER_CM, height: 1.1 * EMU_PER_CM };
const LOGO_PATH = 'word/media/school-logo.png';
const HEADER_RELS = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rIdSchoolLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/school-logo.png"/></Relationships>';

function logoParagraph(logo, ruleColour) {
  const scale = Math.min(LOGO_MAX.width / logo.width, LOGO_MAX.height / logo.height);
  const cx = Math.round(logo.width * scale);
  const cy = Math.round(logo.height * scale);
  return {
    cy,
    xml: `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="8" w:color="${ruleColour}"/></w:pBdr><w:spacing w:before="0" w:after="0"/></w:pPr>`
      + `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="9001" name="School logo" descr="School logo"/>`
      + '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>'
      + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
      + '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="9001" name="school-logo.png"/><pic:cNvPicPr/></pic:nvPicPr>'
      + '<pic:blipFill><a:blip r:embed="rIdSchoolLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
      + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>',
  };
}

/** One Word template in the school's colours, with its logo in the header. Returns new bytes. */
export function brandTemplate(PizZip, bytes, brand) {
  const b = normaliseBrand(brand);
  const colours = brandColours(b);
  const zip = new PizZip(bytes);
  const recolour = (xml) => xml.replace(/(w:(?:color|fill|val)=")([0-9A-Fa-f]{6})(")/g, (m, a, hex, c) => a + (colours[hex.toUpperCase()] || hex) + c);
  for (const name of Object.keys(zip.files)) {
    if (/^word\/(document|styles|numbering|header\d*|footer\d*)\.xml$/.test(name)) zip.file(name, recolour(zip.file(name).asText()));
  }
  if (b.logo) {
    const header = zip.file('word/header1.xml');
    const types = zip.file('[Content_Types].xml');
    if (!header || !types) throw new Error('A letter template has no header to put the logo in');
    const { xml, cy } = logoParagraph(b.logo, b.primary);
    zip.file('word/header1.xml', header.asText().replace(/<w:p>(?:(?!<w:p>).)*<\/w:p>(?=<\/w:hdr>)/s, xml));
    zip.file('word/_rels/header1.xml.rels', HEADER_RELS);
    zip.file(LOGO_PATH, b.logo.png);
    if (!/Extension="png"/i.test(types.asText())) zip.file('[Content_Types].xml', types.asText().replace('<Default ', '<Default Extension="png" ContentType="image/png"/><Default '));
    // Room for the logo above the letter, taken from the deep bottom margin so a letter keeps its length:
    // the text area is as tall as it was without a logo.
    const top = 360 + Math.round(cy / 635) + 250;
    const doc = zip.file('word/document.xml').asText();
    zip.file('word/document.xml', doc.replace(/<w:pgMar w:top="900" w:right="1300" w:bottom="1300"([^>]*)w:header="400"/g,
      `<w:pgMar w:top="${top}" w:right="1300" w:bottom="${Math.max(900, 1300 - (top - 900))}"$1w:header="360"`));
  }
  return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Every template in the school's look. The templates are returned as they are when the brand is the default. */
export function brandTemplates(PizZip, templates, brand) {
  if (!isCustomBrand(brand)) return templates;
  return Object.fromEntries(Object.entries(templates).map(([name, bytes]) => [name, brandTemplate(PizZip, bytes, brand)]));
}

/** The booklet's colours and logo for a brand. */
export function bookletTheme(brand) {
  const b = normaliseBrand(brand);
  return {
    ...DEFAULT_THEME,
    primary: b.primary,
    accent: b.accent,
    logo: b.logo ? { data: b.logo.png || b.logo.data, format: 'PNG', width: b.logo.width, height: b.logo.height } : null,
  };
}
