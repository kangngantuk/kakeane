'use strict';
/**
 * CORE/INDEXNOW/indexnow.autorun.cjs (FLEX BASE)
 * - Autorun 02:05 Asia/Jakarta (catch-up saat boot)
 */

const fsp = require('fs/promises');
const path = require('path');

function tzNow(tz) {
  return new Date(new Date().toLocaleString('en-US', { timeZone: tz || 'Asia/Jakarta' }));
}
function fmtDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const da = String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${da}`;
}
function fmtTime(d) {
  const h = String(d.getHours()).padStart(2,'0');
  const mi = String(d.getMinutes()).padStart(2,'0');
  return `${h}:${mi}`;
}
async function ensureDir(p){ await fsp.mkdir(p, { recursive: true }).catch(()=>{}); }
async function writeAutoState(st) {
  const dir = path.join('RUNTIME','INDEXNOW');
  await ensureDir(dir);
  const p = path.join(dir, 'auto.json');
  const tmp = p + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(st, null, 2), 'utf8');
  await fsp.rename(tmp, p).catch(async()=>{ await fsp.writeFile(p, JSON.stringify(st, null, 2), 'utf8'); });
}
async function readAutoState() {
  const p = path.join('RUNTIME','INDEXNOW','auto.json');
  try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch { return {}; }
}

module.exports = function startIndexNowAuto({ WEB, resolveOrigin, indexNow }) {
  const tz = (WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';
  if (!WEB.INDEXNOW || !WEB.INDEXNOW.enabled) {
    console.log('[indexnow] autorun disabled (WEB.INDEXNOW.enabled=false)');
    return () => {};
  }
  if (!indexNow) {
    try {
      const init = require('./indexnow.router.cjs');
      indexNow = init({ WEB, resolveOrigin });
    } catch (e) {
      console.error('[indexnow] cannot init local router for autorun:', e.message);
      return () => {};
    }
  }

  async function runOnce(reason = 'schedule') {
    const now = tzNow(tz);
    console.log('[indexnow] autorun start | reason=', reason, '|', fmtDate(now), fmtTime(now));
    try {
      const limit = Number(WEB.INDEXNOW.limitPerRun || 100);
      const out = await indexNow.pushNow({ limit, dry: false });
      const status = out.status || (out.ok ? 200 : 500);
      const st = {
        lastDay: fmtDate(now),
        lastRunAt: fmtTime(now),
        lastStatus: status,
        lastCount: out.count || 0
      };
      await writeAutoState(st);
      console.log('[indexnow] autorun done | status=', status, '| count=', st.lastCount);
    } catch (e) {
      const now2 = tzNow(tz);
      const st = {
        lastDay: fmtDate(now2),
        lastRunAt: fmtTime(now2),
        lastStatus: 500,
        lastError: String(e && e.message || e)
      };
      await writeAutoState(st).catch(()=>{});
      console.error('[indexnow] autorun error:', st.lastError);
    }
  }

  function msToNextRun() {
    const now = tzNow(tz);
    const target = tzNow(tz);
    target.setHours(2, 5, 0, 0);
    if (now >= target) target.setDate(target.getDate() + 1);
    return target - now;
  }

  let timer = null;
  async function scheduleNext() {
    const ms = msToNextRun();
    console.log('[indexnow] next run in ~', Math.round(ms/60000), 'min');
    timer = setTimeout(async () => {
      await runOnce('timer');
      scheduleNext();
    }, ms);
  }

  (async () => {
    try {
      const st = await readAutoState();
      const today = fmtDate(tzNow(tz));
      if (st.lastDay !== today) {
        await runOnce('boot-catchup');
      }
    } catch {}
    scheduleNext();
  })();

  return () => { if (timer) clearTimeout(timer); };
};
