'use strict';
/**
 * CORE/INDEXNOW/indexnow.router.cjs (FLEX BASE)
 * - Ambil base path dari WEB.PATHS.baseSearch (atau fallback)
 * - Endpoint:
 *     GET  /__indexnow/status
 *     POST /__indexnow/push?limit=50&dry=1
 * - Helper: attachKeyRoute(app), pushNow({ limit, dry })
 */

const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

function fmtDate(tz = 'Asia/Jakarta') {
  const d = new Date();
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit' });
  return f.format(d);
}
function fmtTime(tz = 'Asia/Jakarta') {
  const d = new Date();
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour:'2-digit', minute:'2-digit' });
  return f.format(d);
}
async function ensureDir(p){ await fsp.mkdir(p, { recursive: true }).catch(()=>{}); }

function buildOriginNoReq(WEB) {
  const server = WEB.SERVER || {};
  const proto = server.externalProtocol || server.protocol || 'http';
  const host  = server.externalHost || server.primaryHost || server.host || '127.0.0.1';
  const port  = Number(server.port || 9001);
  const isStd = (proto === 'http' && port === 80) || (proto === 'https' && port === 443);
  return proto + '://' + host + (isStd ? '' : ':' + port);
}

function getBaseSearch(WEB) {
  let base =
    (WEB.PATHS && WEB.PATHS.baseSearch)
    || (WEB.ROUTE && WEB.ROUTE.NEWS_BASE)
    || '/news';
  base = String(base || '/news').trim();
  if (!base.startsWith('/')) base = '/' + base;
  return base.replace(/\/+$/,'');
}

async function listRecentSlugsFromMeta(limit = 100) {
  const dir = path.join('RUNTIME','INJECT','meta');
  try {
    const ents = await fsp.readdir(dir, { withFileTypes: true });
    const arr = [];
    for (const e of ents) {
      if (!e.isFile() || !e.name.endsWith('.json')) continue;
      const p = path.join(dir, e.name);
      const st = await fsp.stat(p).catch(()=>null);
      if (!st) continue;
      arr.push({ slug: e.name.replace(/\.json$/,''), mtime: st.mtimeMs });
    }
    arr.sort((a,b)=> b.mtime - a.mtime);
    return arr.slice(0, limit).map(x => x.slug);
  } catch {
    return [];
  }
}

async function readAutoState() {
  const p = path.join('RUNTIME','INDEXNOW','auto.json');
  try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch { return {}; }
}
async function writeAutoState(st) {
  const dir = path.join('RUNTIME','INDEXNOW');
  await ensureDir(dir);
  const p = path.join(dir, 'auto.json');
  const tmp = p + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(st, null, 2), 'utf8');
  await fsp.rename(tmp, p).catch(async()=>{ await fsp.writeFile(p, JSON.stringify(st, null, 2), 'utf8'); });
}

function endpointFromWEB(WEB) {
  const cfg = WEB.INDEXNOW || {};
  if (cfg.endpoint) return cfg.endpoint;
  if (cfg.provider === 'bing') return 'https://www.bing.com/indexnow';
  return 'https://api.indexnow.org/indexnow';
}
function keyLocationFromWEB(WEB, origin) {
  const cfg = WEB.INDEXNOW || {};
  const dir = (WEB.PATHS && WEB.PATHS.wwwDir) || (WEB.STATIC && WEB.STATIC.wwwDir) || 'WWW';
  const key = cfg.key || '';
  const override = cfg.keyLocation;
  if (override) return override;
  return origin.replace(/\/+$/,'') + '/' + key + '.txt';
}

async function pushToIndexNow({ WEB, origin, urls = [], dry = false }) {
  const endpoint = endpointFromWEB(WEB);
  const cfg = WEB.INDEXNOW || {};
  const host = (cfg.siteHost || '').trim() || origin.replace(/^https?:\/\//,'').replace(/:\d+$/,'');
  const key = cfg.key || '';
  if (!key) throw new Error('INDEXNOW: missing WEB.INDEXNOW.key');
  if (!urls.length) return { ok:true, status:200, count:0, endpoint, text:'no-urls' };

  const body = {
    host,
    key,
    keyLocation: keyLocationFromWEB(WEB, origin),
    urlList: urls
  };

  if (dry) {
    return { ok:true, dry:true, count: urls.length, endpoint, body };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text().catch(()=> '');
  return { ok: res.ok, status: res.status, text, endpoint, count: urls.length };
}

module.exports = function initIndexNowRouter({ WEB, resolveOrigin }) {
  const router = express.Router();

  router.get('/__indexnow/status', async (req, res) => {
    const state = await readAutoState();
    res.json({
      enabled: !!(WEB.INDEXNOW && WEB.INDEXNOW.enabled),
      endpoint: endpointFromWEB(WEB),
      baseSearch: getBaseSearch(WEB),
      state
    });
  });

  router.post('/__indexnow/push', express.json({ limit: '64kb' }), async (req, res) => {
    try {
      const limit = Number(req.query.limit || req.body.limit || 50);
      const dry = String(req.query.dry || req.body.dry || '0') === '1';
      const slugs = await listRecentSlugsFromMeta(limit);

      const origin = (typeof resolveOrigin === 'function' ? resolveOrigin(req) : '') || buildOriginNoReq(WEB);
      const base = getBaseSearch(WEB);
      const urls = slugs.map(s => origin.replace(/\/+$/,'') + base + '/' + s);

      const out = await pushToIndexNow({ WEB, origin, urls, dry });

      const tz = (WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';
      const next = {
        lastDay: fmtDate(tz),
        lastRunAt: fmtTime(tz),
        lastStatus: out.status || (out.ok ? 200 : 500),
        lastCount: out.count || urls.length
      };
      await writeAutoState(next);

      return res.json({ ok: out.ok, status: next.lastStatus, count: next.lastCount, endpoint: out.endpoint, base, dry, sample: urls.slice(0,5), response: (out.text || '').slice(0,200) });
    } catch (e) {
      const tz = (WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';
      const next = { lastDay: fmtDate(tz), lastRunAt: fmtTime(tz), lastStatus: 500, lastError: String(e && e.message || e) };
      await writeAutoState(next).catch(()=>{});
      return res.status(500).json({ ok:false, error: String(e && e.message || e) });
    }
  });

  // Serve key file at root /<KEY>.txt
  router.attachKeyRoute = (app) => {
    try {
      const cfg = WEB.INDEXNOW || {};
      const key = cfg.key || '';
      if (!key) return;
      const dir = (WEB.PATHS && WEB.PATHS.wwwDir) || (WEB.STATIC && WEB.STATIC.wwwDir) || 'WWW';
      const p = path.join(process.cwd(), dir, key + '.txt');
      app.get('/' + key + '.txt', (req, res) => {
        fs.createReadStream(p).on('error', () => res.status(404).end()).pipe(res.type('text/plain'));
      });
    } catch {}
  };

  // Programmatic push (used by autorun)
  router.pushNow = async ({ limit = 50, dry = false } = {}) => {
    const origin = buildOriginNoReq(WEB);
    const slugs = await listRecentSlugsFromMeta(limit);
    const base = getBaseSearch(WEB);
    const urls = slugs.map(s => origin.replace(/\/+$/,'') + base + '/' + s);
    return pushToIndexNow({ WEB, origin, urls, dry });
  };

  return router;
};
