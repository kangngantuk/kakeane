'use strict';
// CORE/SITEMAP/news.router.cjs — Strictly News Sitemap (parent index + daily children)
const express = require('express');
const WEB = require('../../CONFIG/WEB.js');
const { stores } = require('../DB/lmdb.cjs');

const router = express.Router();

// ---------- helpers ----------
function esc(s) {
  return String(s || '').replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
  });
}
function iso(d) {
  try { return new Date(d).toISOString(); } catch { return new Date().toISOString(); }
}
function canonicalOrigin(req) {
  const proto = (WEB.SERVER && WEB.SERVER.protocol) === 'auto'
    ? (req.headers['x-forwarded-proto'] || req.protocol)
    : ((WEB.SERVER && WEB.SERVER.protocol) || 'http');
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return proto + '://' + host;
}
function basePath() {
  return (WEB.PATHS && WEB.PATHS.baseSearch) || '/search';
}
function capitalizeTitle(s) {
  const sepRE = /([\s-]+)/g;
  return String(s || '').split(sepRE).map(function (part, i) {
    if (i % 2 === 1) return part;
    if (!part) return part;
    const cps = Array.from(part);
    cps[0] = cps[0].toLocaleUpperCase();
    return cps.join('');
  }).join('');
}

// ---------- config ----------
const NEWS_ENABLED = WEB.SEO && WEB.SEO.news && WEB.SEO.news.enabled;
const PREFIX = (WEB.SEO && WEB.SEO.news && WEB.SEO.news.prefix) || 'news-sitemap';
const INDEX_NAME = (WEB.SEO && WEB.SEO.sitemapName) || 'sitemap';
const KEEP_DAYS = Number((WEB.SEO && WEB.SEO.news && WEB.SEO.news.keepDays) || 2);
const MAX_URLS = Number((WEB.SEO && WEB.SEO.news && WEB.SEO.news.maxUrlsPerFile) || 1000);

// ---------- data read ----------
// We group enqueued items by YYYY-MM-DD based on the stores.keywords keys: "<day>|<slug>"
async function listDaysDescending(limitDays) {
  const dates = new Set();
  const it = stores.keywords.getRange({ start: '', end: '\uffff' });
  for await (const kv of it) {
    const k = String(kv.key);
    const m = k.match(/^(\d{4}-\d{2}-\d{2})\|/);
    if (m) dates.add(m[1]);
  }
  const arr = Array.from(dates);
  arr.sort(function (a, b) { return a < b ? 1 : (a > b ? -1 : 0); });
  if (typeof limitDays === 'number' && limitDays > 0) return arr.slice(0, limitDays);
  return arr;
}

async function listSlugsForDay(day) {
  const out = [];
  const start = day + '|';
  const end = day + '|\uffff';
  const it = stores.keywords.getRange({ start, end });
  for await (const kv of it) {
    const k = String(kv.key); // "YYYY-MM-DD|slug"
    const slug = k.split('|')[1];
    if (slug) out.push({ slug, ts: Number(kv.value || 0) });
    if (out.length >= MAX_URLS) break;
  }
  // most recent first
  out.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
  return out;
}

// Try to get better title & timestamps from article meta if exists
async function enrichWithMeta(origin, items) {
  const res = [];
  for (const it of items) {
    const keyMeta = 'article|' + it.slug + '|meta';
    let meta = null;
    try { meta = await stores.article.get(keyMeta); } catch {}
    const created = meta && (meta.createdAt || meta.ts) ? new Date(meta.createdAt || meta.ts) : null;
    const updated = meta && meta.updatedAt ? new Date(meta.updatedAt) : (created || null);
    const title = meta && meta.keyword ? capitalizeTitle(meta.keyword) : capitalizeTitle(it.slug.replace(/-/g, ' '));
    res.push({
      loc: origin + basePath() + '/' + it.slug,
      title,
      pubISO: iso(created || Date.now()),
      lastmodISO: iso(updated || created || Date.now())
    });
    if (res.length >= MAX_URLS) break;
  }
  return res;
}

// ---------- routes ----------
// Only mount when NEWS_ENABLED; do not expose legacy /sitemap.xml unless INDEX_NAME === 'sitemap'
if (NEWS_ENABLED) {

  // Parent index: /{INDEX_NAME}.xml -> sitemapindex with child News files
  router.get('/' + INDEX_NAME + '.xml', async function (req, res) {
    try {
      const origin = canonicalOrigin(req);
      const days = await listDaysDescending(KEEP_DAYS);
      const body = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        days.map(function (d) {
          const loc = origin + '/' + PREFIX + '-' + d + '.xml';
          return '<sitemap><loc>' + esc(loc) + '</loc><lastmod>' + esc(iso(new Date())) + '</lastmod></sitemap>';
        }).join(''),
        '</sitemapindex>'
      ].join('');
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', (WEB.HTTP && WEB.HTTP.cacheControl) || 'public, max-age=60');
      res.status(200).send(body);
    } catch (e) {
      res.status(500).type('text/plain').send('sitemap error');
    }
  });

  // Child: /{PREFIX}-YYYY-MM-DD.xml -> News urlset
  router.get('/' + PREFIX + '-:day.xml', async function (req, res) {
    const day = String(req.params.day || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return res.status(404).type('text/plain').send('not found');
    try {
      const origin = canonicalOrigin(req);
      const raw = await listSlugsForDay(day);
      const items = await enrichWithMeta(origin, raw);

      const pubName = (WEB.SITE && WEB.SITE.name) || 'AGC Site';
      const lang = (WEB.SITE && WEB.SITE.lang) || 'en';

      const urlsetOpen = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">';
      const urls = items.map(function (it) {
        return [
          '<url>',
          '<loc>' + esc(it.loc) + '</loc>',
          '<lastmod>' + esc(it.lastmodISO) + '</lastmod>',
          '<news:news>',
          '<news:publication>',
          '<news:name>' + esc(pubName) + '</news:name>',
          '<news:language>' + esc(lang) + '</news:language>',
          '</news:publication>',
          '<news:publication_date>' + esc(it.pubISO) + '</news:publication_date>',
          '<news:title>' + esc(it.title) + '</news:title>',
          '</news:news>',
          '</url>'
        ].join('');
      }).join('');

      const body = ['<?xml version="1.0" encoding="UTF-8"?>', urlsetOpen, urls, '</urlset>'].join('');
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', (WEB.HTTP && WEB.HTTP.cacheControl) || 'public, max-age=60');
      res.status(200).send(body);
    } catch (e) {
      res.status(500).type('text/plain').send('sitemap error');
    }
  });

} // if NEWS_ENABLED

module.exports = router;
