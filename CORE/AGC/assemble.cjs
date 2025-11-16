
'use strict';
// DDG-only assembler: PAS clickable + FAQ random unique (top1..20) with robust fallback & debug
const cheerio = require('cheerio');
const escape = require('escape-html');
const WEB = require('../../CONFIG/WEB.js');
const { stores } = require('../DB/lmdb.cjs');

const DEBUG = !!process.env.AGC_DEBUG; // set AGC_DEBUG=1 to see logs

function log(...a){ if (DEBUG) console.log('[AGC]', ...a); }
function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }

async function fetchText(url, { timeoutMs=1500, headers={} } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP '+res.status);
    return await res.text();
  } catch (e) {
    log('fetchText error', url, e && e.message);
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function fetchSerp(term) {
  const key = `serp|${term}|v1`;
  const cached = await stores.serp.get(key);
  const now = Date.now();
  if (cached && now - cached.ts < (Number(WEB.TTL?.serpHours ?? 24) * 3600_000)) return cached.data;

  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(term)}&kl=${encodeURIComponent(WEB.AGC?.region || 'wt-wt')}`;
  const html = await fetchText(url, {
    timeoutMs: Number(WEB.AGC?.timeoutSerpMs ?? 1500),
    headers: { 'user-agent': WEB.AGC?.userAgent || 'Mozilla/5.0 (AGC)' }
  });
  if (!html) return [];

  const $ = cheerio.load(html);
  const results = [];
  $('a.result__a').each((_, a) => {
    let href = $(a).attr('href') || '';
    const m = href.match(/[?&]uddg=([^&]+)/);
    if (m) { try { href = decodeURIComponent(m[1]); } catch {} }
    const title = $(a).text().replace(/\s+/g,' ').trim();
    if (!href || !title) return;
    try {
      const u = new URL(href);
      const host = u.hostname.replace(/^www\./,'');
      const bl = Array.isArray(WEB.AGC?.blacklistHosts) ? WEB.AGC.blacklistHosts : [];
      if (bl.includes(host)) return;
    } catch { return; }
    results.push({ url: href, title });
  });
  const data = results.slice(0, Number(WEB.AGC?.serpLimit ?? 20));
  await stores.serp.put(key, { ts: now, data });
  log('SERP fetched', term, 'count=', data.length);
  return data;
}

async function fetchPageExtract(u) {
  const key = `page|${u}`;
  const cached = await stores.page.get(key);
  const now = Date.now();
  if (cached && now - cached.ts < (Number(WEB.TTL?.pageDays ?? 7) * 86400_000)) return cached.data;

  const html = await fetchText(u, {
    timeoutMs: Number(WEB.AGC?.timeoutPageMs ?? 1800),
    headers: { 'user-agent': WEB.AGC?.userAgent || 'Mozilla/5.0 (AGC)' }
  });
  if (!html) return { title: '', paragraphs: [] };

  const $ = cheerio.load(html);
  let scope = $('article'); if (!scope.length) scope = $('main'); if (!scope.length) scope = $('body');

  const paras = [];
  scope.find('p').each((_, p) => {
    let t = $(p).text().replace(/\s+/g, ' ').trim();
    if (t.length >= 40) paras.push(t);
    if (paras.length >= 5) return false;
  });
  const title = ($('title').text() || '').trim();
  const data = { title, paragraphs: paras };
  await stores.page.put(key, { ts: now, data });
  return data;
}

function clipWords(s, maxWords=34) {
  const arr = String(s||'').split(/\s+/);
  return arr.length <= maxWords ? s : arr.slice(0, maxWords).join(' ') + '...';
}

function randInt(n){ return Math.floor(Math.random()*n); }
function shuffle(a){ for(let i=a.length-1;i>0;i--){ const j=randInt(i+1); [a[i],a[j]]=[a[j],a[i]];} return a; }
function normTitle(s){ return String(s||'').toLowerCase().replace(/\s+/g,' ').trim(); }

function defaultSlug(s) {
  const sep = (WEB.SLUG?.separator) || '-';
  const maxLen = Number(WEB.SLUG?.maxLength ?? 70);
  const lower = WEB.SLUG?.lowercase !== false;
  const norm = (WEB.SLUG?.normalize) || 'NFKC';
  let out = String(s||'');
  try { out = out.normalize(norm); } catch {}
  if (lower) out = out.toLowerCase();
  out = out.replace(/[^\p{L}\p{N}]+/gu, sep);
  out = out.replace(new RegExp(`${sep}+`, 'g'), sep).replace(new RegExp(`^${sep}|${sep}$`, 'g'), '');
  if (out.length > maxLen) out = out.slice(0, maxLen);
  return out || sep;
}

async function buildFromTerm(term) {
  const serp = await fetchSerp(term);

  const links = serp.slice(0, Number(WEB.AGC?.toppageMax ?? 10));
  const conc = Math.max(1, Number(WEB.AGC?.fetchConcurrency ?? 4));
  const extracted = [];
  for (let i=0; i<links.length; i+=conc) {
    const batch = links.slice(i, i+conc);
    const arr = await Promise.all(batch.map(async it => {
      const ex = await fetchPageExtract(it.url);
      return { ...it, extract: ex };
    }));
    extracted.push(...arr);
    await sleep(10);
  }

  const sentences = [];
  for (const it of extracted) {
    const arr = it.extract.paragraphs || [];
    for (const p of arr) {
      const sents = p.split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(Boolean);
      for (const s of sents) sentences.push(clipWords(s, 34));
    }
  }
  const contentParas = [];
  for (let i=0; i<sentences.length; i+=6) {
    const chunk = sentences.slice(i, i+6).join(' ');
    if (chunk) contentParas.push(chunk);
    if (contentParas.length >= Math.ceil((Number(WEB.AGC?.targetWords ?? 1500))/90)) break;
  }

  return { serp, extracted, contentParas };
}

async function buildFrozenArticle(keyword, helpers={}) {
  const basePath = helpers.basePath || WEB.PATHS?.baseSearch || '/search';
  const slugify = typeof helpers.slugify === 'function' ? helpers.slugify : defaultSlug;

  const built = await buildFromTerm(keyword);
  const { serp, contentParas } = built;

  // PAS
  const pFrom = Math.max(1, Number(WEB.PAS?.topFrom ?? 1));
  const pTo   = Math.max(pFrom, Number(WEB.PAS?.topTo ?? 10));
  const pSize = Math.max(0, Number(WEB.PAS?.size ?? 10));
  const pasSlice = serp.slice(pFrom-1, pTo);
  const seenPAS = new Set();
  const pas = [];
  for (const it of pasSlice) {
    const k = normTitle(it.title);
    if (!k || seenPAS.has(k)) continue;
    seenPAS.add(k);
    pas.push({ title: it.title, url: it.url });
    if (pas.length >= pSize) break;
  }
  const pasHtml = (WEB.PAS?.enabled !== false && pas.length)
    ? ('<h2>People Also Search</h2><ul>'
        + pas.map(x => {
            const s = slugify(x.title);
            return `<li><a href="${basePath}/${s}">${escape(x.title)}</a></li>`;
          }).join('')
        + '</ul>')
    : '';

  // FAQ — random unique from top1..20, answers = first paragraph of its page
  const fCount = Math.max(1, Number(WEB.FAQ?.count ?? 5));
  const rawPool = serp.slice(0, Math.min(20, serp.length));
  const pasSet = new Set(pas.map(x => normTitle(x.title)));
  const uniq = [];
  const seenQ = new Set();
  for (const it of rawPool) {
    const k = normTitle(it.title);
    if (!k || seenQ.has(k) || pasSet.has(k)) continue;
    seenQ.add(k); uniq.push(it);
  }
  shuffle(uniq);
  let picked = uniq.slice(0, fCount);

  // fallback: kalau kurang dari count, isi pakai SERP lainnya (tetap unik)
  if (picked.length < fCount) {
    for (const it of serp) {
      const k = normTitle(it.title);
      if (!k || pasSet.has(k) || seenQ.has(k)) continue;
      seenQ.add(k); picked.push(it);
      if (picked.length >= fCount) break;
    }
  }

  // last resort: kalau SERP kosong total, buat pertanyaan dari contentParas (Title Case 6-10 kata)
  function titleize(s){
    return String(s||'').replace(/\s+/g,' ').trim().split(' ').slice(0,10).map(w => w.charAt(0).toUpperCase()+w.slice(1)).join(' ');
  }
  if (picked.length === 0 && (WEB.FAQ?.strictTitles !== true)) {
    for (let i=0; i<Math.min(fCount, contentParas.length); i++) {
      const q = titleize(contentParas[i]);
      if (q) picked.push({ title: q, url: '' });
    }
  }

  const faqs = [];
  for (const item of picked) {
    let ans = '';
    if (item.url) {
      try {
        const ex = await fetchPageExtract(item.url);
        if (ex && Array.isArray(ex.paragraphs) && ex.paragraphs.length) {
          ans = (ex.paragraphs.find(p => (p||'').trim().length >= 40) || ex.paragraphs[0] || '').trim();
        }
      } catch {}
    }
    if (!ans) ans = contentParas[faqs.length % Math.max(1, contentParas.length)] || keyword;
    const maxC = Number(WEB.FAQ?.answerMaxChars ?? 400);
    if (ans.length > maxC) ans = ans.slice(0, maxC) + '...';
    faqs.push({ q: item.title, a: ans });
  }

  log('FAQ built: serp=', serp.length, 'picked=', picked.length, 'faqs=', faqs.length);

  const faqHtml = (WEB.FAQ?.enabled !== false && faqs.length)
    ? ('<section class="faq">' + faqs.map(x => `<h2>${escape(x.q)}</h2><p>${escape(x.a)}</p>`).join('') + '</section>')
    : '';

  const contentHtml = contentParas.map(p => `<p>${escape(p)}</p>`).join('\n');

  return { contentHtml, pasHtml, faqHtml, frozen: { pas, faqs }, serp };
}

module.exports = { buildFromTerm, buildFrozenArticle, fetchSerp, fetchPageExtract };
