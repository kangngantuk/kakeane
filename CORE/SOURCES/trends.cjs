'use strict';
/**
 * CORE/SOURCES/trends.cjs — Super Fallback + Robust Headers
 * Order: RSS (multi-locale) → JSON API → (optional) Google News RSS.
 */
const fsp = require('fs/promises');
const path = require('path');
const cheerio = require('cheerio');
const WEB = require('../../CONFIG/WEB.js');

function log(...args){ console.log('[trends]', ...args); }
async function ensureDir(p){ await fsp.mkdir(p, { recursive: true }).catch(()=>{}); }

function todayStrTZ(tz){
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Jakarta', year:'numeric', month:'2-digit', day:'2-digit' });
  return fmt.format(new Date());
}

function cacheFileForSource(src, tz){
  const day = todayStrTZ(tz || (WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta');
  const code = `${src.geo}_${src.hl || 'auto'}_${src.type || 'daily'}_${day}`.replace(/[^A-Za-z0-9_.-]+/g,'_');
  return path.join('RUNTIME','INJECT','trends-cache', code + '.json');
}

function langShort(hl){
  // en-US -> en, id -> id
  const s = String(hl || 'en').toLowerCase();
  return s.split('-')[0];
}

function buildHeaders(geo, hl){
  const referer = `https://trends.google.com/trendingsearches/daily?geo=${encodeURIComponent(geo || 'US')}${hl?`&hl=${encodeURIComponent(hl)}`:''}`;
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
    'Accept': '*/*',
    'Accept-Language': (hl || 'en-US'),
    'Referer': referer,
    // bypass consent wall some regions
    'Cookie': 'CONSENT=YES+cb.2024-01-01-17-p0.en+F+000'
  };
}

async function fetchText(url, { timeoutMs=8000, headers={} } = {}){
  const ctrl = new AbortController();
  const t = setTimeout(()=>ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
    if(!res.ok) throw new Error('HTTP '+res.status);
    return await res.text();
  } finally { clearTimeout(t); }
}

function buildRSS(geo, hl){
  const params = new URLSearchParams();
  params.set('geo', geo || 'US');
  if (hl && hl !== 'auto') params.set('hl', hl);
  return `https://trends.google.com/trends/trendingsearches/daily/rss?${params.toString()}`;
}

function buildRSS_altDomain(geo, hl){
  const params = new URLSearchParams();
  params.set('geo', geo || 'US');
  if (hl && hl !== 'auto') params.set('hl', hl);
  return `https://trends.google.com.hk/trends/trendingsearches/daily/rss?${params.toString()}`;
}

function guessLocaleCandidates(geo, hl){
  const out = [];
  const xhl = (hl || '').trim();
  if (xhl && xhl !== 'auto') out.push(xhl);
  const g = String(geo || '').toUpperCase();
  const byGeo = {
    'US': 'en-US','GB':'en-GB','AU':'en-AU','CA':'en-CA',
    'ID':'id','JP':'ja','FR':'fr','DE':'de','IT':'it','ES':'es',
    'BR':'pt-BR','MX':'es-419','IN':'en-IN'
  };
  const norm = byGeo[g];
  if (norm && !out.includes(norm)) out.push(norm);
  if (!out.includes(null)) out.push(null); // omit hl as last attempt
  return out;
}

function parseItemsFromRSS(xml, { prefix='', suffix='' } = {}){
  const $ = cheerio.load(xml, { xmlMode: true });
  const items = [];
  $('rss channel item').each((_, el)=>{
    const q = $(el).find('title').first().text().trim();
    const newsTitles = [];
    $(el).find('ht\:news_item').each((__, ni)=>{
      const nt = $(ni).find('ht\:news_item_title').first().text().trim();
      if (nt) newsTitles.push(nt);
    });
    if (q) items.push({ query: normalizeTerm(q, { prefix, suffix }), newsTitles });
  });
  return items;
}

function parseItemsFromDailyTrendsJSON(text, { prefix='', suffix='' } = {}){
  const idx = text.indexOf('{');
  const s = idx >= 0 ? text.slice(idx) : text;
  const json = JSON.parse(s);
  const days = (json && json.default && json.default.trendingSearchesDays) || [];
  const items = [];
  for (const day of days){
    const arr = day.trendingSearches || [];
    for (const t of arr){
      const q = t && t.title && t.title.query;
      const arts = (t && (t.articles || t.newsArticles)) || [];
      const newsTitles = [];
      for (const a of arts){
        const ttl = (a && (a.title || a.articleTitle)) || '';
        if (ttl) newsTitles.push(String(ttl).trim());
      }
      if (q) items.push({ query: normalizeTerm(q, { prefix, suffix }), newsTitles });
    }
  }
  return items;
}

function parseItemsFromGoogleNews(xml, geo, hl, { prefix='', suffix='' } = {}){
  const $ = cheerio.load(xml, { xmlMode: true });
  const items = [];
  $('rss channel item > title').each((_, el)=>{
    let t = $(el).text().trim();
    // strip publisher suffix " - CNN"
    t = t.replace(/\s+-\s+[^-]{2,50}$/,'').trim();
    if (t) items.push({ query: normalizeTerm(t, { prefix, suffix }), newsTitles: [] });
  });
  return items;
}

function normalizeTerm(s, { prefix='', suffix='' } = {}){
  let t = String(s || '').trim();
  if (!t) return '';
  if (prefix) t = prefix + t;
  if (suffix) t = t + suffix;
  return t;
}

function uniqBySlug(arr, slugify){
  const out = [];
  const seen = new Set();
  for (const it of arr){
    const g = slugify(it.query || it);
    if (!g) continue;
    if (seen.has(g)) continue;
    seen.add(g);
    out.push(it);
  }
  return out;
}
function uniqByTerm(arr){
  const out = [];
  const seen = new Set();
  for (const it of arr){
    const t = String(it.query || it).toLowerCase();
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(it);
  }
  return out;
}

async function readCachedJSON(file, cacheHours){
  try {
    const st = await fsp.stat(file);
    const ageH = (Date.now() - st.mtimeMs) / 3600000;
    if (ageH <= cacheHours) {
      const raw = await fsp.readFile(file, 'utf8');
      return JSON.parse(raw);
    }
  } catch {}
  return null;
}

async function writeJSON(file, data){
  await ensureDir(path.dirname(file));
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fsp.rename(tmp, file).catch(async()=>{ await fsp.writeFile(file, JSON.stringify(data, null, 2), 'utf8'); });
}

function tzMinutesParam(){
  const off = new Date().getTimezoneOffset();
  return String(-off);
}

async function fetchAllWays(src, opts = {}){
  const { cacheHours=3, prefix='', suffix='', allowNewsFallback=false } = opts;
  const tz = (WEB && WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';
  const file = cacheFileForSource(src, tz);
  const cached = await readCachedJSON(file, cacheHours);
  if (cached){
    if (Array.isArray(cached.items)) return cached.items;
    if (Array.isArray(cached.terms)) return cached.terms.map(q => ({ query: q, newsTitles: [] }));
  }

  const candidates = guessLocaleCandidates(src.geo, src.hl);
  const uaHeaders = buildHeaders(src.geo, (src.hl && src.hl !== 'auto') ? src.hl : candidates[0]);

  // 1) RSS (trends.google.com), trying multiple locales
  for (const hl of candidates){
    try {
      const url = buildRSS(src.geo, hl);
      const xml = await fetchText(url, { timeoutMs: 8000, headers: uaHeaders });
      const items = parseItemsFromRSS(xml, { prefix, suffix });
      await writeJSON(file, { ts: Date.now(), items, url, src, resolved: { kind: 'rss', hl } });
      log('fetched RSS', src.geo, hl || '(no hl)', 'items=', items.length);
      return items;
    } catch (e){
      if (String(e && e.message).includes('HTTP 404')){
        log('RSS 404, try next locale', src.geo, hl || '(no hl)');
        continue;
      }
      log('RSS error', e && e.message);
    }
  }

  // 1b) RSS alt domain (google.com.hk) — kadang lolos geo/consent
  for (const hl of candidates){
    try {
      const url = buildRSS_altDomain(src.geo, hl);
      const xml = await fetchText(url, { timeoutMs: 8000, headers: uaHeaders });
      const items = parseItemsFromRSS(xml, { prefix, suffix });
      await writeJSON(file, { ts: Date.now(), items, url, src, resolved: { kind: 'rss_alt', hl } });
      log('fetched RSS_ALT', src.geo, hl || '(no hl)', 'items=', items.length);
      return items;
    } catch (e){
      if (String(e && e.message).includes('HTTP 404')){
        log('RSS_ALT 404, try next locale', src.geo, hl || '(no hl)');
        continue;
      }
      log('RSS_ALT error', e && e.message);
    }
  }

  // 2) JSON API
  try {
    const apiHl = (src.hl && src.hl !== 'auto') ? src.hl : (candidates[0] || 'en-US');
    const apiUrl = `https://trends.google.com/trends/api/dailytrends?hl=${encodeURIComponent(apiHl)}&tz=${encodeURIComponent(tzMinutesParam())}&geo=${encodeURIComponent(src.geo || 'US')}&ns=15`;
    const jsonText = await fetchText(apiUrl, { timeoutMs: 8000, headers: uaHeaders });
    const items = parseItemsFromDailyTrendsJSON(jsonText, { prefix, suffix });
    await writeJSON(file, { ts: Date.now(), items, apiUrl, src, resolved: { kind: 'api', hl: apiHl } });
    log('fetched API', src.geo, apiHl, 'items=', items.length);
    return items;
  } catch (e){
    log('API error', e && e.message);
  }

  // 3) (optional) Google News RSS fallback
  if (allowNewsFallback){
    try {
      const lang = langShort(src.hl || candidates[0] || 'en-US');
      const gl = String(src.geo || 'US').toUpperCase();
      const url = `https://news.google.com/rss?hl=${encodeURIComponent(src.hl || 'en-US')}&gl=${encodeURIComponent(gl)}&ceid=${encodeURIComponent(gl + ':' + lang)}`;
      const xml = await fetchText(url, { timeoutMs: 8000, headers: uaHeaders });
      const items = parseItemsFromGoogleNews(xml, gl, lang, { prefix, suffix });
      await writeJSON(file, { ts: Date.now(), items, url, src, resolved: { kind: 'gnews', lang } });
      log('fetched GNEWS', gl, lang, 'items=', items.length);
      return items;
    } catch (e){
      log('GNEWS error', e && e.message);
    }
  }

  throw new Error('All RSS/API/GNEWS attempts failed');
}

function normalizeTerm(s, { prefix='', suffix='' } = {}){
  let t = String(s || '').trim();
  if (!t) return '';
  if (prefix) t = prefix + t;
  if (suffix) t = t + suffix;
  return t;
}

async function loadTrendsList(TRENDS){
  const out = [];
  if (!TRENDS) return out;
  const prefix = TRENDS.prefix || '';
  const suffix = TRENDS.suffix || '';
  const cacheHours = Number(TRENDS.cacheHours || 3);
  const dedupeMode = (TRENDS.dedupe || 'slug').toLowerCase();
  const allowNewsFallback = !!TRENDS.allowNewsFallback;

  if (TRENDS.geo && TRENDS.hl !== undefined){
    const src = { geo: TRENDS.geo, hl: TRENDS.hl, type: TRENDS.type || 'daily' };
    try {
      let items = await fetchAllWays(src, { cacheHours, prefix, suffix, allowNewsFallback });
      const max = Number(TRENDS.maxItems || 0);
      if (max > 0) items = items.slice(0, max);
      out.push(...items);
    } catch (e){
      console.error('[trends] single source error', (src.geo + '/' + (src.hl || 'auto')), e && e.message);
    }
  } else if (Array.isArray(TRENDS.sources)){
    for (const src of TRENDS.sources){
      if (!src || !src.geo) continue;
      src.hl = (src.hl === undefined) ? 'auto' : src.hl;
      try {
        let items = await fetchAllWays(src, { cacheHours, prefix, suffix, allowNewsFallback });
        const max = Number(src.maxItems || 0);
        if (max > 0) items = items.slice(0, max);
        out.push(...items);
      } catch (e){
        console.error('[trends] source error', src.geo + '/' + (src.hl || 'auto'), e && e.message);
      }
    }
  }

  if (dedupeMode === 'term'){
    return uniqByTerm(out);
  }
  const { slugify } = require('../UTIL/slug.cjs');
  return uniqBySlug(out, slugify);
}

module.exports = { loadTrendsList, fetchDailyRSS: fetchAllWays };
