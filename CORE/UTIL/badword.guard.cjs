'use strict';
/**
 * Strong BADWORD guard for keyword (and optional image q) at router-level.
 * Mount with:
 *   const attachBadwordGuard = require('../UTIL/badword.guard.cjs');
 *   attachBadwordGuard(router, basePath);
 */
const WEB = require('../../CONFIG/WEB.js');
const { containsBadword } = require('./badword.cjs');
const { resolveOrigin } = require('./origin.cjs');

function stripQuery(u){ return String(u||'').split('?')[0]; }
function urlDecode(s){
  try { return decodeURIComponent(String(s||'').replace(/\+/g,' ')); }
  catch { return String(s||''); }
}
function sepToSpace(slug, sep) {
  const s = String(slug || '');
  const re = new RegExp((sep||'-').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
  return s.replace(re, ' ').replace(/[_%20]+/g,' ').replace(/\s+/g, ' ').trim();
}
function extractSlug(req, basePath){
  const base = String(basePath || '/search');
  const raw = stripQuery(req.originalUrl || req.url || req.path || '');
  // find '/search/' safely even if mounted
  const idx = raw.indexOf(base.endsWith('/') ? base : (base + '/'));
  let slug = (idx >= 0) ? raw.slice(idx + (base.endsWith('/') ? base.length : base.length + 1)) : raw;
  slug = slug.replace(/^\/+/, '');  // remove leading slash if any
  slug = urlDecode(slug);
  return slug;
}

function guardKeyword(req, res, next, basePath){
  const cfg = WEB.BADWORD || {};
  if (!(cfg && (cfg.applyTo === 'keyword' || cfg.applyTo === 'both'))) return next();

  const sep = (WEB.SLUG && WEB.SLUG.separator) || '-';
  const slug = extractSlug(req, basePath);
  const keyword = sepToSpace(slug, sep);

  if (cfg.debug) console.log('[BADWORD] check keyword:', { path:req.originalUrl||req.url||req.path, slug, keyword });

  if (!keyword) return next();
  const hit = containsBadword(keyword);
  if (!hit) return next();

  const act = cfg.action || '404';
  const code = Number(cfg.httpCode || 302);
  if (cfg.debug) console.log('[BADWORD] BLOCK keyword:', hit, '→', act);

  if (act === 'homepage') return res.redirect(code, resolveOrigin(req) + '/');
  if (act === 'external' && cfg.target) return res.redirect(code, cfg.target);
  return res.status(404).type('text/html').send('<!doctype html><title>Not Found</title><h1>404</h1>');
}

function guardImage(req, res, next){
  try {
    const imgCfg = WEB.IMAGE || {};
    const cfg = WEB.BADWORD || {};
    if (!(cfg && (cfg.applyTo === 'keyword' || cfg.applyTo === 'both'))) return next();
    const qkey = imgCfg.queryKey || 'q';
    const q = urlDecode((req.query && req.query[qkey]) || '');
    if (!q) return next();
    if (cfg.debug) console.log('[BADWORD] check image q:', q);
    const hit = containsBadword(q);
    if (!hit) return next();

    const act = cfg.action || '404';
    const code = Number(cfg.httpCode || 302);
    if (cfg.debug) console.log('[BADWORD] BLOCK image q:', hit, '→', act);

    if (act === 'homepage') return res.redirect(code, resolveOrigin(req) + '/');
    if (act === 'external' && cfg.target) return res.redirect(code, cfg.target);
    return res.status(404).type('text/html').send('<!doctype html><title>Not Found</title><h1>404</h1>');
  } catch (e) {
    if (WEB.BADWORD && WEB.BADWORD.debug) console.log('[BADWORD] image guard error:', e && e.message);
    return next();
  }
}

module.exports = function attachBadwordGuard(router, basePath = '/search') {
  if (!router || typeof router.use !== 'function') return;
  // Keyword guard on the /search prefix
  router.use(basePath, (req, res, next) => {
    try { return guardKeyword(req, res, next, basePath); }
    catch (e) { if (WEB.BADWORD && WEB.BADWORD.debug) console.log('[BADWORD] guard error:', e && e.message); return next(); }
  });
  // Optional guard for image endpoint (prevents bypass via /image?q=...)
  if (WEB.IMAGE && WEB.IMAGE.path) {
    router.use(WEB.IMAGE.path, (req, res, next) => guardImage(req, res, next));
  }
};
