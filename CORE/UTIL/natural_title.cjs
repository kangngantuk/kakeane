'use strict';
const WEB = require('../../CONFIG/WEB.js');
const { slugify } = require('./slug.cjs');

function langCode() {
  const v = (WEB && (WEB.SITE && WEB.SITE.lang) || (WEB && WEB.LANG) || 'en').toLowerCase();
  return v.startsWith('id') ? 'id' : 'en';
}

const LEX = {
  en: { latest:'Latest News', dies:'Dies', announces:'Announces', launches:'Launches', guide:'Guide', update:'Update' },
  id: { latest:'Berita Terbaru', meninggal:'Meninggal', umumkan:'Umumkan', rilis:'Rilis', panduan:'Panduan', update:'Update' }
};

function classify(newsTitles){
  const s = (newsTitles||[]).join(' • ').toLowerCase();
  if (/(obituar|dies|passed away|meninggal|wafat)/.test(s)) return 'obit';
  if (/(launch|rilis|release|announce|umumkan|perkenalkan|meluncur|meluncurkan)/.test(s)) return 'launch';
  if (/(how to|panduan|cara)/.test(s)) return 'guide';
  if (/\bvs\b/.test(s)) return 'vs';
  return 'news';
}

function pickYear(newsTitles){
  const m = (newsTitles||[]).join(' ').match(/\b(20\d{2})\b/);
  return m ? m[1] : null;
}

function buildNatural(rawTerm, newsTitles=[], opts={}){
  const lang = langCode();
  const W = LEX[lang];
  const year = pickYear(newsTitles);
  const kind = classify(newsTitles);

  const term = String(rawTerm||'').trim().replace(/\s+/g,' ').replace(/["'`]/g,'');
  let title, slugSeed;

  if (lang==='id'){
    if (kind==='obit')       { title = `${term} ${W.meninggal}: ${W.latest}`;             slugSeed = `${term} meninggal`; }
    else if (kind==='launch'){ title = `${term} ${W.rilis}: ${W.update}${year? ' '+year:''}`; slugSeed = `${term} rilis ${year||''}`; }
    else if (kind==='guide'){ title = `${W.panduan} ${term}${year? ' '+year:''}`;         slugSeed = `panduan ${term} ${year||''}`; }
    else if (kind==='vs')   { title = `${term} vs: ${W.latest}`;                          slugSeed = `${term} vs`; }
    else                    { title = `${term}: ${W.latest}${year? ' '+year:''}`;         slugSeed = `${term} ${W.update} ${year||''}`; }
  } else {
    if (kind==='obit')       { title = `${term} ${W.dies}: ${W.latest}`;                  slugSeed = `${term} dies`; }
    else if (kind==='launch'){ title = `${term} ${W.launches}: ${W.update}${year? ' '+year:''}`; slugSeed = `${term} launches ${year||''}`; }
    else if (kind==='guide'){ title = `${term} ${W.guide}${year? ' '+year:''}`;           slugSeed = `${term} guide ${year||''}`; }
    else if (kind==='vs')   { title = `${term} vs: ${W.latest}`;                          slugSeed = `${term} vs`; }
    else                    { title = `${term}: ${W.latest}${year? ' '+year:''}`;         slugSeed = `${term} ${W.update} ${year||''}`; }
  }

  const maxSlugLen = Number(opts.maxSlugLen || 60);
  let slug = slugify(slugSeed.replace(/\s+/g,' ').trim());
  if (slug.length > maxSlugLen) slug = slug.slice(0, maxSlugLen).replace(/-+$/,'');

  return { titleSuggested: title, slugFinal: slug, kind, year };
}

module.exports = { buildNatural };
