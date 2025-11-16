'use strict';
/**
 * WORKER PATCH: inline badword (no STT2 dependency)
 * - Uses WEB.BADWORD.file (list), boundary, minLen, whitelist.
 * - Applies only to keyword terms (applyTo: 'keyword').
 * - Skips bad terms but ALWAYS ADVANCES cursor (no loop).
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const WEB = require('../CONFIG/WEB.js');

const TZ = (WEB && WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';
const INJECT = Object.assign({
  enable: true,
  perDay: 15,
  postingHours: '08:00-23:00',
  sourceFile: 'DATA/keywords.txt',
  strictBadword: true
}, (WEB && WEB.INJECT) || {});

const SOURCE_FILE = path.isAbsolute(INJECT.sourceFile)
  ? INJECT.sourceFile
  : path.join(process.cwd(), INJECT.sourceFile);

const RUNTIME_DIR = path.join(process.cwd(), 'RUNTIME', 'INJECT');
const STATE_FILE  = path.join(RUNTIME_DIR, 'state.json');

let stores = null;
try { ({ stores } = require('../CORE/DB/lmdb.cjs')); } catch (_) {}

function log(...args) { console.log('[worker-injector]', ...args); }

// ---------- Time helpers ----------
function nowLocalDate(tz) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return fmt.format(new Date());
}
function parseHM(s){ const [h,m]=String(s||'').split(':').map(Number); return {h:h||0,m:m||0}; }
function getWindowBounds(tz, postingHours){
  const todayStr = nowLocalDate(tz);
  const [startS, endS] = String(postingHours||'00:00-23:59').split('-');
  const {h:sh,m:sm} = parseHM(startS); const {h:eh,m:em} = parseHM(endS);
  const assumedOffsetMinutes = tz==='Asia/Jakarta' ? 420 : 0;
  const parts = new Intl.DateTimeFormat('en',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const y  = Number(parts.find(p=>p.type==='year').value);
  const mo = Number(parts.find(p=>p.type==='month').value);
  const d  = Number(parts.find(p=>p.type==='day').value);
  function makeUTC(h,m){ const t = Date.UTC(y,mo-1,d,h,m,0) - assumedOffsetMinutes*60*1000; return new Date(t); }
  return { todayStr, start: makeUTC(sh,sm), end: makeUTC(eh,em) };
}
function msUntil(date){ return Math.max(0, date.getTime()-Date.now()); }
function minutesBetween(a,b){ return Math.max(0, Math.floor((b.getTime()-a.getTime()) / 60000)); }

// ---------- Files & state ----------
async function ensureDir(p){ await fsp.mkdir(p,{recursive:true}).catch(()=>{}); }
async function sha1OfFile(file){
  const stat = await fsp.stat(file);
  const h = crypto.createHash('sha1');
  const fd = await fsp.open(file,'r');
  try{
    const size = Math.min(stat.size, 1024*1024);
    const buf = Buffer.alloc(size);
    await fd.read(buf,0,size,0);
    h.update(buf); h.update(String(stat.size)); h.update(String(stat.mtimeMs));
    return h.digest('hex');
  } finally { await fd.close(); }
}
async function loadKeywords(file){
  const raw = await fsp.readFile(file,'utf8');
  return raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
}
async function loadState(){ try{ return JSON.parse(await fsp.readFile(STATE_FILE,'utf8')); }catch{return null;} }
async function saveState(st){ await ensureDir(RUNTIME_DIR); const tmp=STATE_FILE+'.tmp'; await fsp.writeFile(tmp,JSON.stringify(st,null,2),'utf8'); await fsp.rename(tmp,STATE_FILE); }

// ---------- Slug ----------
function slugify(s){
  const sep = (WEB && WEB.SLUG && WEB.SLUG.separator) || '-';
  const max = (WEB && WEB.SLUG && WEB.SLUG.maxLength) || 70;
  const norm= (WEB && WEB.SLUG && WEB.SLUG.normalize) || 'NFKC';
  return String(s).normalize(norm).toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, sep).replace(/-+/g,'-').replace(/^-|-$/g,'').slice(0,max);
}

// ---------- LMDB enqueue ----------
async function enqueueKeyword(term, dayStr){
  const slug = slugify(term);
  const key = `${dayStr}|${slug}`;
  if (stores && stores.keywords){
    const existed = await stores.keywords.get(key);
    if (!existed) await stores.keywords.put(key, Date.now());
    return { slug, key, existed: !!existed };
  }
  return { slug, key, existed: false };
}

// ---------- Inline Badword ----------
let BADWORD_CACHE = null;
async function ensureBadwordList() {
  if (BADWORD_CACHE) return BADWORD_CACHE;
  const cfg = WEB.BADWORD || {};
  let words = [];
  if (cfg.file) {
    const p = path.isAbsolute(cfg.file) ? cfg.file : path.join(process.cwd(), cfg.file);
    try {
      const raw = await fsp.readFile(p, 'utf8');
      words = raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    } catch {
      // ignore missing file
    }
  }
  const whitelist = Array.isArray(cfg.whitelist) ? cfg.whitelist : [];
  const minLen = Number(cfg.minLen)||0;
  const boundary = !!cfg.boundary;
  // Build regex list
  const escaped = words
    .filter(w => w.length >= minLen)
    .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const patterns = escaped.map(e => boundary ? `(?:^|\\b)${e}(?:\\b|$)` : e);
  const re = patterns.length ? new RegExp(patterns.join('|'), 'i') : null;
  const whiteRe = whitelist.length ? new RegExp(whitelist.map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'), 'i') : null;
  BADWORD_CACHE = { re, whiteRe, boundary, minLen };
  return BADWORD_CACHE;
}

async function isBadword(term) {
  if (!INJECT.strictBadword) return false;
  if (!WEB.BADWORD) return false;
  const { re, whiteRe } = await ensureBadwordList();
  if (!re) return false;
  if (whiteRe && whiteRe.test(term)) return false;
  return re.test(term);
}

// ---------- Main ----------
(async function main(){
  if (!INJECT.enable){ log('INJECT.enable=false — injector disabled'); return; }

  await ensureDir(RUNTIME_DIR);

  let fileId;
  try{ fileId = await sha1OfFile(SOURCE_FILE); }
  catch(e){ console.error('[worker-injector] cannot read keywords file:', SOURCE_FILE, e&&e.message); return; }

  const keywords = await loadKeywords(SOURCE_FILE);
  log(`Loaded ${keywords.length} keywords from ${SOURCE_FILE}`);

  let state = await loadState();
  const today0 = nowLocalDate(TZ);

  if (!state || state.fileId !== fileId){
    state = { fileId, cursor: 0, day: today0, sentToday: 0, totalSent: 0 };
    log('state initialized/reset. cursor=0');
  } else {
    if (state.cursor > keywords.length) state.cursor = keywords.length;
    if (state.day !== today0){ state.day = today0; state.sentToday = 0; }
  }
  await saveState(state);

  function computeIntervalMs(){
    const b = getWindowBounds(TZ, INJECT.postingHours);
    const active = minutesBetween(b.start, b.end);
    const per = Math.max(0, Number(INJECT.perDay)||0);
    if (per<=0) return 60*60*1000;
    const ms = Math.floor((active/per)*60*1000);
    return Math.max(60*1000, ms);
  }
  const intervalMs = computeIntervalMs();
  log(`Window: ${INJECT.postingHours} TZ=${TZ} | perDay=${INJECT.perDay} | intervalMs=${intervalMs}`);

  async function tick(){
    try{
      const b = getWindowBounds(TZ, INJECT.postingHours);
      const now = Date.now();

      if (state.day !== b.todayStr){ state.day = b.todayStr; state.sentToday = 0; await saveState(state); log('new day — reset sentToday, cursor', state.cursor); }

      if (now < b.start.getTime()){ const d = msUntil(b.start); log(`before window; sleep ${Math.ceil(d/60000)}m`); return setTimeout(tick, d); }
      if (now >= b.end.getTime()){ const tmr = new Date(b.start.getTime()+24*60*60*1000); const d = msUntil(tmr); log(`after window; sleep ${Math.ceil(d/60000)}m`); return setTimeout(tick, d); }

      if ((Number(INJECT.perDay)||0)>0 && state.sentToday >= INJECT.perDay){
        const tmr = new Date(b.start.getTime()+24*60*60*1000);
        const d = msUntil(tmr); log(`quota reached (${state.sentToday}/${INJECT.perDay}); sleep ${Math.ceil(d/60000)}m`);
        return setTimeout(tick, d);
      }

      if (state.cursor >= keywords.length){
        log('cursor reached end of keywords; sleeping interval');
        return setTimeout(tick, intervalMs);
      }

      const idx = state.cursor;
      const term = keywords[idx];

      if (await isBadword(term)){
        log(`skip badword idx=${idx} term="${term}"`);
        state.cursor = idx + 1;
        await saveState(state);
        return setTimeout(tick, Math.min(intervalMs, 15000));
      }

      const res = await enqueueKeyword(term, state.day);

      state.cursor = idx + 1;
      state.sentToday += 1;
      state.totalSent += 1;
      await saveState(state);

      log(`processed #${state.totalSent} (today ${state.sentToday}/${INJECT.perDay}) idx=${idx} slug="${res.slug}"${res.existed?' (duplicate existed; counted)':''}`);

      setTimeout(tick, intervalMs);
    } catch (e){
      console.error('[worker-injector] ERROR:', e && e.stack || e);
      setTimeout(tick, 5*60*1000);
    }
  }

  const b0 = getWindowBounds(TZ, INJECT.postingHours);
  const now0 = Date.now();
  if (now0 < b0.start.getTime()){ const d=msUntil(b0.start); log(`before window; sleep ${Math.ceil(d/60000)}m`); setTimeout(tick, d); }
  else if (now0 >= b0.end.getTime()){ const tmr=new Date(b0.start.getTime()+24*60*60*1000); const d=msUntil(tmr); log(`after window; sleep ${Math.ceil(d/60000)}m`); setTimeout(tick, d); }
  else { setTimeout(tick, 1000); }
})();
