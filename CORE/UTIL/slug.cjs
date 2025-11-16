// CORE/UTIL/slug.cjs ""” Unicode-safe slugify respecting WEB.SLUG
const WEB = require('../../CONFIG/WEB.js');

function escapeRegex(s){ return s.replace(/[-/\^$*+?.()|[\]{}]/g, '\\$&'); }

function slugify(input, opt = {}) {
  const cfg = Object.assign({}, WEB.SLUG || {}, opt || {});
  let s = String(input == null ? '' : input);

  // Normalize & case
  if (cfg.normalize) { try { s = s.normalize(cfg.normalize); } catch {} }
  if (cfg.lowercase) s = s.toLowerCase();

  // Replace punctuation/symbols with space if configured
  if (cfg.stripPunct !== false) {
    try {
      s = s.replace(/[\p{P}\p{S}]+/gu, ' ');
    } catch {
      // Fallback if unicode properties unsupported
      s = s.replace(/[^\w\s\u00C0-\uFFFF]+/g, ' ');
    }
  }

  // Replace any whitespace or '/' with separator
  const sep = cfg.separator || '-';
  s = s.replace(/[\s/]+/g, sep);

  // Collapse multiple separators
  const sepEsc = escapeRegex(sep);
  const reMulti = new RegExp(sepEsc + '+', 'g');
  s = s.replace(reMulti, sep);

  // Trim leading/trailing separators
  const reTrim = new RegExp('^' + sepEsc + '+|' + sepEsc + '+$', 'g');
  s = s.replace(reTrim, '');

  // Enforce max length by code points
  const max = Number(cfg.maxLength || 70);
  const cp = Array.from(s);
  if (max > 0 && cp.length > max) {
    s = cp.slice(0, max).join('');
    s = s.replace(reTrim, '');
  }

  if (!s) s = sep;
  return s;
}

module.exports = { slugify };
