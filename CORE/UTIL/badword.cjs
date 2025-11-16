
'use strict';
const fs = require('fs');
const path = require('path');
const WEB = require('../../CONFIG/WEB.js');

/**
 * BADWORD guard — super resilient:
 * - Handles engines without Unicode properties or lookbehind
 * - Skips ultra‑generic tokens (configurable)
 * - minLen gate
 * - Debug logs
 * - Optional content-scan auto‑guard for huge lists
 */

let cache = { words: [], mtime: 0, compiled: null };

const GENERIC_SKIP = new Set([
  'http','https','www','com','net','org','html','htm','php','amp','share','login','click','home'
]);

function escapeRe(s){ return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function triesBuildRegex(pat){
  // Try 1: Unicode lookbehind
  try { return { re: new RegExp(`(?<!\\p{L}|\\p{N})(?:${pat})(?!\\p{L}|\\p{N})`, 'iu'), mode: 'lookbehind-u' }; } catch {}
  // Try 2: Unicode w/o lookbehind
  try { return { re: new RegExp(`(^|[^\\p{L}\\p{N}])(${pat})(?=$|[^\\p{L}\\p{N}])`, 'iu'), mode: 'nobh-u' }; } catch {}
  // Try 3: ASCII lookbehind
  try { return { re: new RegExp(`(?<![A-Za-z0-9])(?:${pat})(?![A-Za-z0-9])`, 'i'), mode: 'lookbehind-a' }; } catch {}
  // Try 4: ASCII w/o lookbehind
  try { return { re: new RegExp(`(^|[^A-Za-z0-9])(${pat})(?=$|[^A-Za-z0-9])`, 'i'), mode: 'nobh-a' }; } catch {}
  return null;
}

function normalizeWords(words){
  const wl = (WEB.BADWORD?.whitelist || []).map(x => String(x).toLowerCase().trim()).filter(Boolean);
  const minLen = Number(WEB.BADWORD?.minLen ?? 3);
  const respectGeneric = WEB.BADWORD?.respectGeneric !== false; // default true
  const uniq = [];
  const seen = new Set();
  for (let w of words) {
    w = String(w).toLowerCase().trim();
    if (!w) continue;
    if (w.length < minLen) continue;
    if (respectGeneric && GENERIC_SKIP.has(w)) continue;
    if (seen.has(w)) continue;
    if (wl.includes(w)) continue;
    seen.add(w); uniq.push(w);
  }
  return uniq;
}

function compile(words){
  const uniq = normalizeWords(words);
  if (!uniq.length) return null;

  const useBoundary = WEB.BADWORD?.boundary !== false; // default true
  const debug = !!WEB.BADWORD?.debug;

  if (!useBoundary) {
    debug && console.log('[BADWORD] compile: substring mode — items:', uniq.length);
    return { type: 'substring', list: uniq };
  }

  const pat = uniq.map(escapeRe).join('|');
  const rx = triesBuildRegex(pat);
  if (rx && rx.re) {
    debug && console.log('[BADWORD] compile:', rx.mode, 'items:', uniq.length);
    return { type: 'regex', mode: rx.mode, re: rx.re, list: uniq };
  }

  debug && console.log('[BADWORD] compile: fallback substring — items:', uniq.length);
  return { type: 'substring', list: uniq };
}

function loadWords(){
  const file = path.resolve(process.cwd(), WEB.BADWORD?.file || 'DATA/badword.txt');
  try {
    const st = fs.statSync(file);
    if (st.mtimeMs === cache.mtime && cache.compiled) return cache;
    const txt = fs.readFileSync(file, 'utf8');
    const words = txt.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    cache = { words, mtime: st.mtimeMs, compiled: compile(words) };
  } catch {
    cache = { words: [], mtime: 0, compiled: compile([]) };
  }
  return cache;
}

function shouldSkipContentScan(){
  // Auto-guard: kalau daftar terlalu besar, konten scan bisa berat/overblocking
  const max = Number(WEB.BADWORD?.contentScanMaxList ?? 5000);
  const { compiled } = loadWords();
  if (!compiled) return false;
  const n = compiled.list ? compiled.list.length : 0;
  return n > max;
}

function containsBadword(text){
  if (!text) return null;
  const { compiled } = loadWords();
  if (!compiled) return null;
  const t = String(text).toLowerCase();
  const debug = !!WEB.BADWORD?.debug;

  if (compiled.re) {
    const m = t.match(compiled.re);
    const hit = m ? (m[2] || m[0] || true) : null;
    if (hit && debug) console.log('[BADWORD] HIT(', compiled.mode || 'regex', '):', hit);
    return hit;
  }
  // substring scan
  for (const w of compiled.list) {
    if (t.includes(w)) {
      if (debug) console.log('[BADWORD] HIT(substring):', w);
      return w;
    }
  }
  return null;
}

module.exports = { containsBadword, loadWords, shouldSkipContentScan };
