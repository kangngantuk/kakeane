'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const WEB = require('../CONFIG/WEB.js');
let TRENDS = null;
try { TRENDS = require('../CONFIG/TRENDS.js'); } catch { TRENDS = { enabled:false }; }

const trendsPath = path.join(__dirname, '..', 'CORE', 'SOURCES', 'trends.cjs');
const { loadTrendsList } = require(trendsPath);

const { containsBadword } = require('../CORE/UTIL/badword.cjs');
const { buildNatural } = require('../CORE/UTIL/natural_title.cjs');
const { slugify } = require('../CORE/UTIL/slug.cjs');
const { stores } = require('../CORE/DB/lmdb.cjs');

function log(...a){ console.log('[worker-trends]', ...a); }

const TZ = (WEB && WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';

function nowLocalDate(tz){
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit' });
  return fmt.format(new Date());
}
function parseHM(s){ const [h,m] = String(s||'').split(':').map(Number); return {h:h||0, m:m||0}; }
function getWindowBounds(tz, postingHours){
  const todayStr = nowLocalDate(tz);
  const [startS, endS] = String(postingHours||'00:00-23:59').split('-');
  const {h:sh,m:sm} = parseHM(startS); const {h:eh,m:em} = parseHM(endS);
  const parts = new Intl.DateTimeFormat('en',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const y  = Number(parts.find(p=>p.type==='year').value);
  const mo = Number(parts.find(p=>p.type==='month').value);
  const d  = Number(parts.find(p=>p.type==='day').value);
  function makeLocal(h,m){ const dt = new Date(Date.UTC(y,mo-1,d,h,m,0)); return dt; }
  return { todayStr, start: makeLocal(sh,sm), end: makeLocal(eh,em) };
}
function msUntil(date){ return Math.max(0, date.getTime() - Date.now()); }

const RUNTIME_DIR = path.join('RUNTIME','INJECT');
const STATE_FILE  = path.join(RUNTIME_DIR, 'state-trends.json');
const META_DIR    = path.join(RUNTIME_DIR, 'meta');

async function ensureDir(p){ await fsp.mkdir(p,{recursive:true}).catch(()=>{}); }

async function saveState(st){ await ensureDir(RUNTIME_DIR); const tmp = STATE_FILE + '.tmp'; await fsp.writeFile(tmp, JSON.stringify(st,null,2),'utf8'); await fsp.rename(tmp, STATE_FILE).catch(async()=>{ await fsp.writeFile(STATE_FILE, JSON.stringify(st,null,2),'utf8'); }); }
async function loadState(){ try { return JSON.parse(await fsp.readFile(STATE_FILE,'utf8')); } catch { return null; } }

function isBadword(term){ return !!containsBadword(term); }

async function enqueueBySlug(slug, dayStr){
  const key = `${dayStr}|${slug}`;
  if (stores && stores.keywords){
    const existed = await stores.keywords.get(key);
    if (!existed) await stores.keywords.put(key, Date.now());
    return { key, existed: !!existed };
  }
  return { key, existed: false };
}

function computeIntervalMs(perDay, postingHours){
  if (!perDay || perDay <= 1) return 60*1000;
  const { start, end } = getWindowBounds(TZ, postingHours);
  const durMs = Math.max(0, end.getTime() - start.getTime());
  const activeMs = Math.max(1, Math.min(durMs || (14*3600000), 20*3600000));
  return Math.max(60*1000, Math.floor(activeMs / perDay));
}

function digestOf(list){
  const s = list.map(it => (typeof it === 'string') ? it : (it.query + '|' + (it.newsTitles||[]).join(' • '))).join('\n');
  return crypto.createHash('sha1').update(Buffer.from(s,'utf8')).digest('hex');
}

(async function main(){
  if (!TRENDS || TRENDS.enabled === false){
    log('disabled via CONFIG/TRENDS.js'); return;
  }

  const postingHours = TRENDS.postingHours || (WEB.INJECT && WEB.INJECT.postingHours) || '08:00-23:30';
  const perDay = Number(TRENDS.perDay || 0);
  const intervalMs = computeIntervalMs(perDay, postingHours);
  const naturalize = (TRENDS.naturalize !== false);
  const maxSlugLen = Number(TRENDS.maxSlugLen || 60);

  let state = await loadState() || { day: nowLocalDate(TZ), sentToday: 0, totalSent: 0, cursor: 0, digest: '' };

  async function materializeList(){
    let list = await loadTrendsList(TRENDS);
    if (Array.isArray(list) && typeof list[0] === 'string'){
      list = list.map(q => ({ query: q, newsTitles: [] }));
    }
    return { list, digest: digestOf(list) };
  }

  let { list: items, digest } = await materializeList();

  async function tick(){
    try {
      const b = getWindowBounds(TZ, postingHours);
      const now = Date.now();

      if (state.day !== b.todayStr){
        state.day = b.todayStr; state.sentToday = 0; state.cursor = 0;
        await saveState(state);
        const m = await materializeList(); items = m.list; digest = m.digest;
        log('new day — reset sentToday & cursor');
      }

      const m2 = await materializeList();
      if (m2.digest !== digest){
        items = m2.list; digest = m2.digest;
        state.cursor = Math.min(state.cursor, items.length);
        await saveState(state);
        log('refreshed list; len=', items.length);
      }

      if (now < b.start.getTime()){ const d = msUntil(b.start); log(`before window; sleep ${Math.ceil(d/60000)}m`); return setTimeout(tick, d); }
      if (now >= b.end.getTime()){ const tmr = new Date(b.start.getTime()+24*3600000); const d = msUntil(tmr); log(`after window; sleep ${Math.ceil(d/60000)}m`); return setTimeout(tick, d); }

      if (perDay > 0 && state.sentToday >= perDay){
        const tmr = new Date(b.start.getTime()+24*3600000); const d = msUntil(tmr);
        log(`quota reached (${state.sentToday}/${perDay}); sleep ${Math.ceil(d/60000)}m`);
        return setTimeout(tick, d);
      }

      if (!items || items.length === 0){
        log('no trends items; sleeping 10m'); return setTimeout(tick, 10*60*1000);
      }
      if (state.cursor >= items.length){
        log('cursor reached end of list; sleeping interval');
        return setTimeout(tick, intervalMs);
      }

      const it = items[state.cursor]; // { query, newsTitles }
      const raw = (typeof it === 'string') ? it : (it.query || '');
      const newsTitles = (typeof it === 'string') ? [] : (it.newsTitles || []);

      let slug, titleSuggested;
      if (naturalize){
        const built = require('../CORE/UTIL/natural_title.cjs').buildNatural(raw, newsTitles, { maxSlugLen });
        slug = built.slugFinal;
        titleSuggested = built.titleSuggested;
      } else {
        titleSuggested = raw;
        const { slugify } = require('../CORE/UTIL/slug.cjs');
        slug = slugify((raw + ' update').trim()).slice(0, maxSlugLen).replace(/-+$/,'');
      }

      if (!!require('../CORE/UTIL/badword.cjs').containsBadword(titleSuggested)){
        log(`skip BADWORD idx=${state.cursor} title="${titleSuggested}"`);
        state.cursor++; await saveState(state);
        return setTimeout(tick, Math.min(intervalMs, 15000));
      }

      const res = await enqueueBySlug(slug, state.day);
      state.cursor++;
      state.sentToday += 1;
      state.totalSent += 1;
      await saveState(state);

      try {
        await ensureDir(META_DIR);
        const metaPath = path.join(META_DIR, `${slug}.json`);
        await fsp.writeFile(metaPath, JSON.stringify({
          term: raw,
          title: titleSuggested,
          newsSample: newsTitles.slice(0,3)
        }, null, 2), 'utf8');
      } catch {}

      log(`enqueued slug="${slug}" existed=${res.existed} today=${state.sentToday}/${perDay}`);
      setTimeout(tick, intervalMs);

    } catch (e){
      console.error('[worker-trends] ERROR', e && e.stack || e);
      setTimeout(tick, 5*60*1000);
    }
  }

  log(`start | postingHours=${postingHours} perDay=${perDay} intervalMs=${intervalMs} naturalize=${naturalize}`);
  setTimeout(tick, 1000);
})();
