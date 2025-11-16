'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function exists(p){ try { fs.accessSync(p, fs.constants.R_OK); return true; } catch { return false; } }

function titleCase(s){
  return String(s||'').split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ').replace(/\s+/g,' ').trim();
}
function prettifyFromSlug(slug){
  let s = String(slug||'').replace(/[-_]+/g,' ');
  try { s = decodeURIComponent(s); } catch {}
  s = s.replace(/\s+/g,' ').trim();
  return titleCase(s);
}
async function readMetaTitle(slug){
  const metaPath = path.join('RUNTIME','INJECT','meta', `${slug}.json`);
  if (!exists(metaPath)) return null;
  try {
    const raw = await fsp.readFile(metaPath, 'utf8');
    const j = JSON.parse(raw);
    const t = j && (j.title || j.titleSuggested);
    return t ? String(t).trim() : null;
  } catch {
    return null;
  }
}
async function resolveTitleForSlug(slug, opts = {}){
  let TRENDS = {};
  try { TRENDS = require('../../CONFIG/TRENDS.js'); } catch {}
  const titleMax = Number(opts.titleMax ?? TRENDS.titleMax ?? 0);
  const metaTitle = await readMetaTitle(slug);
  let title = metaTitle || prettifyFromSlug(slug);
  if (titleMax > 0 && title.length > titleMax){
    const cut = title.slice(0, titleMax);
    const lastSpace = cut.lastIndexOf(' ');
    title = (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s\-_,.:;]+$/,'') + '…';
  }
  return title;
}
module.exports = { resolveTitleForSlug, prettifyFromSlug };
