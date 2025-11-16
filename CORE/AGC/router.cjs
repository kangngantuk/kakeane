// CORE/AGC/router.cjs — article route + /image endpoint (SVG), ASCII-safe + Schema JSON
'use strict';
const crypto = require('crypto');
const express = require('express');
const path = require('path');
const WEB = require('../../CONFIG/WEB.js');
const attachBadwordGuard = require('../UTIL/badword.guard.cjs');
const { slugify } = require('../UTIL/slug.cjs');
const { renderFile } = require('../UTIL/template.cjs');
const { buildFrozenArticle } = require('./assemble.cjs');
const { stores } = require('../DB/lmdb.cjs');
const schema = require('../SEO/schema.cjs'); // NEW: schema builder

// [MOUNT:OPTIONAL_ADS] Optional ad/analytics injectors (no-op if modules missing)
let injectAds = (ctx/*, place*/)=>ctx;
let injectHistats = (ctx)=>ctx;
try { injectAds = require('../UTIL/ads.cjs').injectAds || injectAds; } catch {}
try { injectHistats = require('../UTIL/histats.cjs').injectHistats || injectHistats; } catch {}
let createHostGuard = () => (req,res,next)=>next();
try { createHostGuard = require('../MW/host_guard.cjs'); } catch {}
const router = express.Router();

// Host Guard untuk router ini
const __ALLOWED = (WEB.SERVER && WEB.SERVER.allowedHosts) || [
  (WEB.SITE && WEB.SITE.domain) || 'example.com',
  'www.' + ((WEB.SITE && WEB.SITE.domain) || 'example.com')
];
const __PRIMARY = (WEB.SERVER && WEB.SERVER.primaryHost) || ((WEB.SITE && WEB.SITE.domain) || 'example.com');
router.use(createHostGuard({
  allowedHosts: __ALLOWED,
  primaryHost: __PRIMARY,
  mode: 'redirect',
  trustForwarded: true,
  protocol: (WEB.SERVER && WEB.SERVER.protocol) || 'auto'
}));


function canonicalOrigin(req){

// [MOUNT:ETAG] Basic bot detector by User-Agent
function isBot(req){
  try {
    const ua = (req && (req.headers['user-agent']||req.get && req.get('User-Agent'))) || '';
    const s = String(ua||'').toLowerCase();
    return /(googlebot|bingbot|slurp|duckduckbot|yandexbot|baiduspider|sogou|exabot|facebot|ia_archiver|twitterbot|applebot|semrushbot|ahrefsbot|mj12bot|dotbot|seznambot|petalbot)/.test(s);
  } catch { return false; }
}
  const proto = WEB.SERVER.protocol === 'auto' ? (req.headers['x-forwarded-proto'] || req.protocol) : WEB.SERVER.protocol;
  const host  = req.headers['x-forwarded-host'] || req.headers.host;
  return proto + '://' + host;
}
function decodeParam(p){ try { return decodeURIComponent(p || ''); } catch { return String(p||''); } }
function capitalizeTitle(s){
  const sepRE = /([\s-]+)/g;
  return String(s||'').split(sepRE).map((part, i) => {
    if (i % 2 === 1) return part;
    if (!part) return part;
    const cps = Array.from(part);
    cps[0] = cps[0].toLocaleUpperCase();
    return cps.join('');
  }).join('');
}
function stripHtml(html){
  return String(html||'')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')  // <-- these backslashes are inside a JS string; we will re-literal below
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g,' ')
    .replace(/\s+/g, ' ')
    .trim();
}
// Fix the two regex lines above to real regex literals at runtime (avoid templating step issues)
(function fixStripHtml(){
  const src = stripHtml.toString();
  if (src.includes('[\\s\\S]')) {
    // Rebind with proper regex literals
    stripHtml = function(html){
      return String(html||'')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g,' ')
        .replace(/\s+/g, ' ')
        .trim();
    };
  }
})()
// ===== [MOUNT:NEWS_TOUCH] Helpers (auto-register AGC URL into news sitemap) =====
function localDateStr(tz) {
  try {
    const Z = tz || (WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';
    return new Date().toLocaleString('en-CA', { timeZone: Z, year:'numeric', month:'2-digit', day:'2-digit' });
  } catch { 
    return new Date().toISOString().slice(0,10);
  }
}
async function _touchNewsSitemapDaySlug(dayStr, slug) {
  try {
    if (!dayStr || !slug) return;
    const key = `${dayStr}|${slug}`;
    await stores.keywords.put(key, Date.now());
  } catch (e) { /* best-effort only */ }
}
// ===== [MOUNT:NEWS_TOUCH] End helpers =====
;


// -------- X-Robots-Tag helpers (minimal: google-only + bad-bot block) --------
function classifyBotUA(ua) {
  if (!ua) return 'regular';
  ua = String(ua);
  const bad = /(AhrefsBot|SemrushBot|MJ12bot|DotBot|BLEXBot|SEOkicks|MegaIndex|Sogou|PetalBot|Bytespider|DataForSeoBot|CCBot|GPTBot)/i;
  const good = /(Googlebot|Google-InspectionTool|Googlebot-News)/i;
  if (bad.test(ua)) return 'bad';
  if (good.test(ua)) return 'good';
  return 'regular';
}
function setXRobotsHeaders(res, ua) {
  const stance = classifyBotUA(ua);
  if (stance === 'bad') {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    return;
  }
  const directives = 'index, follow, max-image-preview:large';
  res.set('X-Robots-Tag', `googlebot: ${directives}`);
  res.append('X-Robots-Tag', `googlebot-news: ${directives}`);
}
function clip(s, n){ const a = Array.from(String(s||'')); return a.length<=n ? String(s||'') : a.slice(0,n).join('') + '…'; }
function fmtDT(d, lang, tz, dateStyle='medium', timeStyle='short'){
  try { return new Intl.DateTimeFormat(lang || 'en', { dateStyle, timeStyle, timeZone: tz || 'UTC' }).format(d); }
  catch { return d.toISOString(); }
}

const base = (WEB.PATHS && WEB.PATHS.baseSearch) || '/search';
attachBadwordGuard(router, base);

/* ----------------------------- IMAGE ENDPOINT ----------------------------- */
const IMG_PATH = (WEB.IMAGE && WEB.IMAGE.path) || '/image';
const QK       = (WEB.IMAGE && WEB.IMAGE.queryKey) || 'q';

function escapeXml(s){
  return String(s||'').replace(/[&<>"']/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'})[c] || c; });
}
function wrapLines(text, maxChars){
  const out = [];
  const words = String(text||'').split(/\s+/);
  let line = '';
  for (const w of words){
    const test = line ? line + ' ' + w : w;
    if (Array.from(test).length > maxChars) {
      if (line) out.push(line);
      if (Array.from(w).length > maxChars) {
        const arr = Array.from(w);
        while (arr.length) out.push(arr.splice(0, maxChars).join(''));
        line = '';
      } else {
        line = w;
      }
    } else {
      line = test;
    }
  }
  if (line) out.push(line);
  return out.slice(0, 6);
}
function buildSVG(opts){
  const width    = Number(opts.width || 800);
  const height   = Number(opts.height || 420);
  const text     = String(opts.text || '');
  const align    = opts.align || 'center';
  const fontSize = Number(opts.fontSize || 36);
  const fontFamily = opts.fontFamily || "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif";
  const padding  = Number(opts.padding || 24);
  const bgA      = opts.bgA || '#0ea5e9';
  const bgB      = opts.bgB || '#1e40af';
  const fg       = opts.fg  || '#ffffff';

  const t = escapeXml(text);
  const lines = wrapLines(t, Math.max(12, Math.floor((width - padding*2) / (fontSize*0.6))));
  const lineHeight = Math.round(fontSize * 1.25);
  const totalTextH = lineHeight * lines.length;
  const contentY = Math.round((height - totalTextH)/2) + fontSize;
  var anchor = 'middle';
  var x = Math.round(width/2);
  if (align === 'left'){ anchor = 'start'; x = padding; }
  if (align === 'right'){ anchor = 'end'; x = width - padding; }
  const tspans = lines.map(function(ln, i){ return '<tspan x="' + x + '" y="' + (contentY + i*lineHeight) + '">' + ln.replace(/[&<>"]/g, '') + '</tspan>'; }).join('');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + t + '">\n'
  + '  <defs>\n'
  + '    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">\n'
  + '      <stop offset="0%" stop-color="' + bgA + '"/>\n'
  + '      <stop offset="100%" stop-color="' + bgB + '"/>\n'
  + '    </linearGradient>\n'
  + '  </defs>\n'
  + '  <rect x="0" y="0" width="' + width + '" height="' + height + '" fill="url(#g)"/>\n'
  + '  <g fill="' + fg + '" font-family="' + fontFamily + '" font-size="' + fontSize + '" font-weight="700" text-anchor="' + anchor + '">\n'
  + '    <text>' + tspans + '</text>\n'
  + '  </g>\n'
  + '</svg>';
}

router.get(IMG_PATH, function(req, res){
  const q = req.query[QK] || '';
  const variant = String(req.query.v || '');
  const cfg = WEB.IMAGE || {};
  function pick(v){
    if (v === 'view' && cfg.view) return cfg.view;
    if (v === 'original' && cfg.original) return cfg.original;
    return cfg.article || { width: 800, height: 420 };
  }
  const size = pick(variant);
  const width  = Number(size.width || 800);
  const height = Number(size.height || 420);

  const textCfg = (WEB.IMAGE && WEB.IMAGE.text) || {};
  const svg = buildSVG({
    text: q,
    width: width, height: height,
    align: textCfg.align || 'center',
    fontSize: Number(textCfg.fontSize || 36),
    fontFamily: textCfg.fontFamily || "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif",
    padding: Number(textCfg.padding || 24),
    bgA: textCfg.bgA || '#0ea5e9',
    bgB: textCfg.bgB || '#1e40af',
    fg:  textCfg.fg  || '#ffffff'
  });

  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', (WEB.HTTP && WEB.HTTP.cacheControl) ? WEB.HTTP.cacheControl : 'public, max-age=60');
  res.end(svg);
});

/* ------------------------------ ARTICLE ROUTE ----------------------------- */
router.get(base + '/*', async function(req,res){
  const rest = req.params[0] || '';
  const raw  = decodeParam(rest);
  const desired = slugify(raw);
  const current = rest;

  if (!current || current !== desired) {
    const url = canonicalOrigin(req) + base + '/' + desired;
    return res.redirect(301, url);
  }

  const sep = (WEB.SLUG && WEB.SLUG.separator) || '-';
  const keyword = String(desired).split(sep).join(' ');

  try {
    const built = await buildFrozenArticle(keyword, { basePath: base, slugify });
    const origin = canonicalOrigin(req);
    const canonical = origin + base + '/' + desired;

    const metaKey = 'article|' + desired + '|meta';
    const now = Date.now();
    let meta = null;
    try { meta = await stores.article.get(metaKey); } catch {}
    if (!meta || typeof meta !== 'object') {
      meta = { ts: now, createdAt: now, updatedAt: now, keyword: keyword };
    } else {
      if (!meta.createdAt) meta.createdAt = meta.ts || now;
      meta.updatedAt = now;
    }
    try { await stores.article.put(metaKey, meta); } catch {}

    const published = new Date(meta.createdAt || now);
    const modified  = new Date(meta.updatedAt || now);

    

    // [MOUNT:ETAG] Conditional ETag for AGC article (304 bot-only by default)
    try {
      const basis = [
        String(built && built.contentHtml || ''),
        String(built && built.pasHtml || ''),
        String(desired || '')
      ].join('|');
      const etag = '"' + crypto.createHash('sha1').update(basis).digest('hex') + '"';
      const lastMod = new Date(meta && (meta.updatedAt || meta.createdAt) || Date.now()).toUTCString();
      res.set('ETag', etag);
      res.set('Last-Modified', lastMod);
      res.set('Cache-Control', (WEB.HTTP && WEB.HTTP.cacheControl) ? WEB.HTTP.cacheControl : 'public, max-age=0, must-revalidate');
      const inm = req.headers['if-none-match'];
      const norm = t => String(t||'').trim().replace(/^W\//,'');
      const botOnly = (WEB && WEB.HTTP && WEB.HTTP.botConditional304) !== false; // default true (304 only for bots)
      if (inm && norm(inm) === norm(etag)) {
        if (!botOnly || isBot(req)) {
          return res.status(304).end();
        }
        // else: human client gets full 200 response
      }
    } catch {}
    // [MOUNT:NEWS_TOUCH] record day|slug for news sitemap
    try { await _touchNewsSitemapDaySlug(localDateStr(), desired); } catch {}

const qk  = (WEB.IMAGE && WEB.IMAGE.queryKey) || 'q';
    const imgPath = (WEB.IMAGE && WEB.IMAGE.path) || '/image';
    const imageSrc = imgPath + '?' + qk + '=' + encodeURIComponent(keyword);
    const image = {
      src: imageSrc,
      width: (WEB.IMAGE && WEB.IMAGE.article && WEB.IMAGE.article.width) || 800,
      height:(WEB.IMAGE && WEB.IMAGE.article && WEB.IMAGE.article.height)|| 420,
      alt: keyword
    };

    const metaMax = (WEB.SEO && WEB.SEO.metaDescriptionMax) ? Number(WEB.SEO.metaDescriptionMax) : 160;
    let firstPara = '';
    try {
      const m = String(built.contentHtml||'').match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      if (m) firstPara = stripHtml(m[1]);
    } catch {}
    let pageDesc = firstPara || (built.frozen && built.frozen.pas && built.frozen.pas[0] && built.frozen.pas[0].title) || keyword;
    pageDesc = clip(pageDesc, (isFinite(metaMax) && metaMax>0) ? metaMax : 160);

    const tz = (WEB.TIME && WEB.TIME.timezone) || 'Asia/Jakarta';
    const lang = (WEB.SITE && WEB.SITE.lang) || 'en';

    const ctx = {
      site: {
        name: (WEB.SITE && WEB.SITE.name) || 'AGC',
        tagline: (WEB.SITE && WEB.SITE.tagline) || '',
        description: (WEB.SITE && WEB.SITE.description) || '',
        author: (WEB.SITE && WEB.SITE.author) || '',
        keywords: (WEB.SITE && WEB.SITE.keywords) || '',
        lang: lang,
        verifications: (WEB.SITE && WEB.SITE.verifications) || {}
      },
      author: {
        name: (WEB.SITE && WEB.SITE.author) || '',
        url: canonical,
        image: '/favicon.ico'
      },
      page: {
        title: capitalizeTitle(keyword),
        canonical: canonical,
        description: pageDesc,
        publishedAtISO: published.toISOString(),
        modifiedAtISO: modified.toISOString(),
        publishedAt: fmtDT(published, lang, tz),
        modifiedAt: fmtDT(modified, lang, tz)
      },
      time: { timezone: tz },
      image: image,
      contentHtml: built.contentHtml,
      pasHtml: built.pasHtml || '',
      faqHtml: built.faqHtml || ''
    };

    // Build schema JSON-LD and expose to template as ctx.schema
    try {
      const faqs = (built && built.frozen && Array.isArray(built.frozen.faqs)) ? built.frozen.faqs : [];
      const schemas = schema.buildArticleSchemas({
        term: keyword,
        canonical: canonical,
        origin: origin,
        faqs: faqs,
        imageUrl: imageSrc,
        description: pageDesc,
        publishedISO: ctx.page.publishedAtISO,
        modifiedISO: ctx.page.modifiedAtISO,
        basePath: base,
        site: WEB.SITE
      });
      ctx.schema = {
        script: schemas.toScriptAll(),
        script_faq: schemas.toScriptFAQ(),
        script_breadcrumb: schemas.toScriptBreadcrumb(),
        script_news: schemas.toScriptNews(),
        json: schemas.toJsonAll(),
        faq_json: schemas.toJsonFAQ(),
        breadcrumb_json: schemas.toJsonBreadcrumb(),
        news_json: schemas.toJsonNews()
      };
    } catch {}

    const tplPath = path.join(process.cwd(), 'TEMPLATE', 'article.html');
    let html = renderFile(tplPath, injectHistats(injectAds(ctx, 'agcSearch')));
    if (!html) {
      html = '<!doctype html>\n'
           + '<html lang="' + ctx.site.lang + '">\n'
           + '<head><meta charset="utf-8"><title>' + ctx.page.title + '</title>'
           + '<meta name="description" content="' + ctx.page.description + '">'
           + '<link rel="canonical" href="' + ctx.page.canonical + '">'
           + (ctx.schema && ctx.schema.script ? ctx.schema.script : '')
           + '</head><body><main>'
           + '<h1>' + ctx.page.title + '</h1>'
           + '<img src="' + ctx.image.src + '" width="' + ctx.image.width + '" height="' + ctx.image.height + '" alt="' + ctx.image.alt + '">'
           + '<article>' + ctx.contentHtml + ctx.pasHtml + ctx.faqHtml + '</article>'
           + '</main></body></html>';
    }
    try { setXRobotsHeaders(res, req.headers['user-agent'] || ''); } catch {}

    res.type('html').send(html);
  } catch (e) {
    res.status(500).send('Error');
  }
});

module.exports = router;