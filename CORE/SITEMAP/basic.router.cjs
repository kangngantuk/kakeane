// CORE/SITEMAP/basic.router.cjs
// Non-News Sitemap (parent -> child with auto-split per day and per-part)
// Source of URLs: LMDB `stores.keywords` entries injected by worker-injector (YYYY-MM-DD|slug).
// This sitemap DOES NOT depend on whether a URL has been visited/rendered.
// Version: v1.0

const express = require('express');
const { stores } = require('../DB/lmdb.cjs'); // assumes CORE/DB/lmdb.cjs exports { stores }

/**
 * @param {Object} opts
 * @param {Object} opts.WEB - full WEB config
 * @param {Function} [opts.resolveOrigin] - optional util(req) -> "https://host"
 * @returns Express middleware (router)
 */
module.exports = function basicSitemap(opts = {}) {
  const WEB = opts.WEB || {};
  const router = express.Router();

  const BASIC = Object.assign({
    enabled: true,
    indexName: 'sitemap-index.xml',        // parent index path
    prefix: 'sitemap',                      // child base name: /sitemap-YYYY-MM-DD.xml
    itemsPerChild: 5000,                    // urls per child (Google allows up to 50k; stay roomy)
    maxDaysInIndex: 3650,                   // limit how many distinct days to include in index (10y)
    priority: 0.6,
    changefreq: 'daily',
    lastmodStrategy: 'articleUpdated',      // 'articleUpdated' | 'enqueueTime'
    cacheControl: 'public, max-age=300',
  }, WEB?.SEO?.basic || {});

  if (!BASIC.enabled) return (req, res, next) => next();

  function canonicalOrigin(req) {
    if (typeof opts.resolveOrigin === 'function') return opts.resolveOrigin(req);
    const protoCfg = WEB?.SERVER?.protocol || 'auto';
    const xfProto = req.get('x-forwarded-proto');
    const proto = (protoCfg === 'auto' ? (xfProto || req.protocol) : protoCfg);
    const host = req.get('x-forwarded-host') || req.get('host');
    return `${proto}://${host}`;
  }

  function basePath() {
    return (WEB?.PATHS?.baseSearch || '/search').replace(/\/+$/, '');
  }

  function iso(d) {
    try {
      return new Date(d).toISOString();
    } catch {
      return new Date().toISOString();
    }
  }

  function escapeXml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  // ---- LMDB helpers ----

  async function listDistinctDays(limit) {
    const days = new Set();
    for await (const kv of stores.keywords.getRange({})) {
      const k = String(kv.key); // "YYYY-MM-DD|slug"
      const cut = k.indexOf('|');
      if (cut > 0) {
        days.add(k.slice(0, cut));
      }
    }
    const arr = Array.from(days);
    arr.sort();        // ascending
    arr.reverse();     // descending (newest first)
    const max = limit || BASIC.maxDaysInIndex;
    if (arr.length > max) arr.length = max;
    return arr;
  }

  async function listItemsForDay(day) {
    const start = `${day}|`;
    const end = `${day}|\uffff`;
    const items = [];
    for await (const kv of stores.keywords.getRange({ start, end })) {
      const k = String(kv.key);
      const cut = k.indexOf('|');
      if (cut < 0) continue;
      const slug = k.slice(cut + 1);
      const ts = Number(kv.value || 0) || Date.now();
      items.push({ slug, ts });
    }
    // newest first
    items.sort((a, b) => b.ts - a.ts);
    return items;
  }

  async function enrich(origin, items) {
    const out = [];
    for (const it of items) {
      let updated = it.ts;
      let created = it.ts;
      let title = it.slug.replace(/-/g, ' ');
      try {
        const metaKey = `article|${it.slug}|meta`;
        const meta = await stores.article.get(metaKey);
        if (meta && typeof meta === 'object') {
          if (meta.updatedAt) updated = +new Date(meta.updatedAt);
          if (meta.createdAt) created = +new Date(meta.createdAt);
          if (meta.keyword) title = String(meta.keyword);
        }
      } catch {}
      const loc = `${origin}${basePath()}/${encodeURIComponent(it.slug)}`;
      const lastmod =
        (BASIC.lastmodStrategy === 'enqueueTime')
          ? new Date(it.ts)
          : new Date(updated || created || it.ts);
      out.push({ ...it, loc, title, lastmod });
    }
    return out;
  }

  function chunk(array, size) {
    const out = [];
    for (let i = 0; i < array.length; i += size) out.push(array.slice(i, i + size));
    return out;
  }

  // ---- Renderers ----

  function renderIndex(origin, dayParts) {
    let xml = '';
    xml += '<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n';
    xml += '<sitemapindex xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n';
    for (const d of dayParts) {
      for (const p of d.parts) {
        xml += '  <sitemap>\n';
        xml += `    <loc>${escapeXml(origin + p.path)}</loc>\n`;
        if (p.lastmod) xml += `    <lastmod>${iso(p.lastmod)}</lastmod>\n`;
        xml += '  </sitemap>\n';
      }
    }
    xml += '</sitemapindex>\n';
    return xml;
  }

  function renderChild(urls) {
    let xml = '';
    xml += '<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n';
    xml += '<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n';
    for (const u of urls) {
      xml += '  <url>\n';
      xml += `    <loc>${escapeXml(u.loc)}</loc>\n`;
      if (u.lastmod) xml += `    <lastmod>${iso(u.lastmod)}</lastmod>\n`;
      xml += `    <changefreq>${escapeXml(BASIC.changefreq)}</changefreq>\n`;
      xml += `    <priority>${String(BASIC.priority)}</priority>\n`;
      xml += '  </url>\n';
    }
    xml += '</urlset>\n';
    return xml;
  }

  // ---- ROUTES ----

  router.get('/' + (BASIC.indexName || 'sitemap-index.xml'), async (req, res, next) => {
    try {
      const origin = canonicalOrigin(req);
      const days = await listDistinctDays(BASIC.maxDaysInIndex);
      const dayParts = [];
      for (const day of days) {
        const items = await listItemsForDay(day);
        if (!items.length) continue;
        const enriched = await enrich(origin, items);
        const chunks = chunk(enriched, BASIC.itemsPerChild);
        const parts = chunks.map((c, i) => {
          const lastmod = c.reduce((m, x) => (!m || x.lastmod > m ? x.lastmod : m), null);
          const partSuffix = (chunks.length > 1) ? `-${i + 1}` : '';
          const path = `/${BASIC.prefix}-${day}${partSuffix}.xml`;
          return { part: i + 1, lastmod, path };
        });
        const dayLastmod = parts.reduce((m, x) => (!m || x.lastmod > m ? x.lastmod : m), null);
        dayParts.push({ day, parts, lastmod: dayLastmod });
      }

      const xml = renderIndex(origin, dayParts);
      if (BASIC.cacheControl) res.set('Cache-Control', BASIC.cacheControl);
      res.type('application/xml; charset=utf-8').send(xml);
    } catch (e) {
      next(e);
    }
  });

  const childRe = () => new RegExp(`^/${BASIC.prefix}-(\\d{4}-\\d{2}-\\d{2})(?:-(\\d+))?\\.xml$`);
  router.get(childRe(), async (req, res, next) => {
    try {
      const url = req.url;
      const m = url.match(childRe());
      if (!m) return res.status(404).end();
      const day = m[1];
      const part = m[2] ? parseInt(m[2], 10) : 1;

      const origin = canonicalOrigin(req);
      const items = await listItemsForDay(day);
      if (!items.length) return res.status(404).end();

      const enriched = await enrich(origin, items);
      const chunks = chunk(enriched, BASIC.itemsPerChild);
      if (part < 1 || part > chunks.length) return res.status(404).end();

      const urls = chunks[part - 1];
      const xml = renderChild(urls);
      if (BASIC.cacheControl) res.set('Cache-Control', BASIC.cacheControl);
      res.type('application/xml; charset=utf-8').send(xml);
    } catch (e) {
      next(e);
    }
  });

  return router;
};
