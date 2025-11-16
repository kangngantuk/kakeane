'use strict';
// Simple {{var}} renderer with support for dot paths AND hyphenated keys.
// - Matches {{ url-next-page }}, {{ image.src }}, {{name-web}}, etc.
// - Does NOT HTML-escape by default (your templates control it).

const fs = require('fs');
const path = require('path');

function getByPath(ctx, keyPath) {
  // keyPath may include dots and hyphens. We split ONLY on dots.
  // A segment may still contain hyphens, which are valid object keys via bracket access.
  const segments = String(keyPath).split('.');
  let cur = ctx;
  for (const seg of segments) {
    if (cur == null) return '';
    // direct property including hyphen
    if (Object.prototype.hasOwnProperty.call(cur, seg)) {
      cur = cur[seg];
    } else {
      // last resort: try exact key (no transform)
      cur = cur[seg];
    }
  }
  return cur == null ? '' : cur;
}

function renderString(tpl, ctx = {}) {
  if (!tpl) return '';
  // Allow {{- var }} syntax to trim both sides (optional)
  tpl = tpl.replace(/{{-\s*/g, '{{').replace(/\s*-}}/g, '}}');

  // Match variable tokens including a-z, A-Z, 0-9, underscore, dot, and hyphen
  const re = /{{\s*([A-Za-z0-9_.-]+)\s*}}/g;

  return tpl.replace(re, (_, key) => {
    const val = getByPath(ctx, key);
    if (val === undefined || val === null) return '';
    return String(val);
  });
}

function renderFile(filePath, ctx = {}) {
  try {
    const abs = path.resolve(filePath);
    const content = fs.readFileSync(abs, 'utf8');
    return renderString(content, ctx);
  } catch (e) {
    return '';
  }
}

module.exports = { renderString, renderFile };
