
'use strict';
const express = require('express');
const WEB = require('../../CONFIG/WEB.js');

const router = express.Router();

router.get('/__config', (req, res) => {
  let loadedFrom = '';
  try { loadedFrom = require.resolve('../../CONFIG/WEB.js'); } catch {}
  const payload = {
    loadedFrom,
    SITE: WEB.SITE,
    SERVER: WEB.SERVER,
    PATHS: WEB.PATHS,
    SLUG: WEB.SLUG,
    AGC: {
      serpLimit: WEB.AGC && WEB.AGC.serpLimit,
      toppageMax: WEB.AGC && WEB.AGC.toppageMax,
      fetchConcurrency: WEB.AGC && WEB.AGC.fetchConcurrency,
      region: WEB.AGC && WEB.AGC.region,
      targetWords: WEB.AGC && WEB.AGC.targetWords,
      renderMode: WEB.AGC && WEB.AGC.renderMode
    },
    IMAGE: WEB.IMAGE,
    PAS: WEB.PAS,
    FAQ: WEB.FAQ,
    HOME: WEB.HOME,
    SEO: {
      sitemapName: WEB.SEO && WEB.SEO.sitemapName,
      news: WEB.SEO && WEB.SEO.news
    }
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload, null, 2));
});

module.exports = router;
