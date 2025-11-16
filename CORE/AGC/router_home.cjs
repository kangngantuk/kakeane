// CORE/AGC/router_home.cjs — homepage with simple bot-only conditional 304
'use strict';
const express = require('express');
const path = require('path');
const WEB = require('../../CONFIG/WEB.js');
const { stores } = require('../DB/lmdb.cjs');
const { renderFile } = require('../UTIL/template.cjs');
const { resolveOrigin } = require('../UTIL/origin.cjs');
const { sendConditionalIfBot, makeETagFrom } = require('../UTIL/etag.cjs');

const router = express.Router();

function esc(s){ return String(s||''); }

router.get('/', async (req,res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
    const pageSize = Number(WEB.HOME && WEB.HOME.pageSize || 15);

    // Fetch today's queued keywords (fast scan)
    const today = new Date().toISOString().slice(0,10);
    const start = today;
    const end = today + '\uffff';
    const items = [];
    for await (const kv of stores.keywords.getRange({ start, end })) {
      const k = String(kv.key); // yyyy-mm-dd|slug
      const parts = k.split('|');
      if (parts.length < 2) continue;
      items.push({ slug: parts[1], ts: Number(kv.value || 0) });
      if (items.length >= page * pageSize) break;
    }
    items.sort((a,b)=> (b.ts||0)-(a.ts||0));

    // Compute current page slice
    const startIdx = (page-1)*pageSize;
    const pageItems = items.slice(startIdx, startIdx + pageSize);

    // Bot-only conditional (based on page, first/last slug & count)
    const fp = makeETagFrom('home|' + page + '|' + (pageItems[0]?.slug||'') + '|' + (pageItems[pageItems.length-1]?.slug||'') + '|' + pageItems.length);
    if (sendConditionalIfBot(req, res, { etag: fp, lastModified: new Date(today + 'T00:00:00Z') })) return;

    // Render cards HTML
    const base = (WEB.PATHS && WEB.PATHS.baseSearch) || '/search';
    const cards = pageItems.map(row => {
      const loc = base + '/' + row.slug;
      return (
        '<article class="card">'
        + '<a class="thumb url-post" href="' + loc + '"><img src="/image?q=' + encodeURIComponent(row.slug.replace(/-/g,' ')) + '" alt=""></a>'
        + '<div class="card-content">'
        + '<h3 class="card-title"><a class="url-post" href="' + loc + '">' + esc(row.slug.replace(/-/g,' ')) + '</a></h3>'
        + '<div class="meta">' + new Date(row.ts||Date.now()).toISOString().slice(0,16).replace('T',' ') + '</div>'
        + '</div></article>'
      );
    }).join('\n');

    const prevPage = (page>1) ? ('/?page=' + (page-1)) : '';
    const nextPage = (pageItems.length === pageSize) ? ('/?page=' + (page+1)) : '';

    const ctx = {
      lang: (WEB.SITE && WEB.SITE.lang) || 'en',
      title: (WEB.SITE && WEB.SITE.name) || 'Home',
      description: (WEB.SITE && WEB.SITE.description) || '',
      'cannonical': resolveOrigin(req) + (page>1? ('/?page=' + page) : '/'),
      'url-back-page': prevPage,
      'url-next-page': nextPage,
      'name-web': (WEB.SITE && WEB.SITE.name) || 'AGC',
      'path-pages': (WEB.PATHS && WEB.PATHS.pagesPath) || 'pages',
      'time-publish-datetime': new Date().toISOString(),
      author: (WEB.SITE && WEB.SITE.author) || '',
      content: cards,
      analytic: ''
    };

    const tplPath = path.join(process.cwd(), 'TEMPLATE', 'home.html');
    let html = renderFile(tplPath, ctx);
    if (!html) {
      html = '<!doctype html><html><head><meta charset="utf-8"><title>' + ctx.title + '</title></head><body>'
        + '<main><div class="list-card">' + cards + '</div>'
        + '<div class="button-container"><a class="button-back" href="' + (prevPage||'#') + '">Back</a>'
        + '<a class="button-next" href="' + (nextPage||'#') + '">Next</a></div></main></body></html>';
    }

    res.setHeader('Cache-Control', (WEB.HTTP && WEB.HTTP.cacheControl) || 'public, max-age=60');
    res.type('html').send(html);
  } catch (e) {
    res.status(500).send('Error');
  }
});

module.exports = router;
