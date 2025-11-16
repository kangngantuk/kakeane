const fs = require('fs');
const path = require('path');
const escapeHtml = require('escape-html');

const TEMPLATE_PATH = path.join(__dirname, '../../TEMPLATE/article.html');
let TEMPLATE_CACHE = null;

function getTemplate() { return TEMPLATE_CACHE || (TEMPLATE_CACHE = fs.readFileSync(TEMPLATE_PATH, 'utf8')); }
function lookup(obj, key) { return key.split('.').reduce((v, k) => (v && v[k] !== undefined ? v[k] : ''), obj); }

function renderMustache(str, data) {
  str = str.replace(/\{\{\{\s*([\w\.\-]+)\s*\}\}\}/g, (_, k) => { const v = lookup(data, k); return v == null ? '' : String(v); });
  str = str.replace(/\{\{\#\s*([\w\.\-]+)\s*\}\}([\s\S]*?)\{\{\/\s*\1\s*\}\}/g, (_, k, inner) => {
    const v = lookup(data, k); if (!v) return ''; return inner.replace(/\{\{\s*([\w\.\-]+)\s*\}\}/g, (m, kk) => {
      const vv = lookup(data, kk); return vv == null ? '' : escapeHtml(String(vv));
    });
  });
  str = str.replace(/\{\{\s*([\w\.\-]+)\s*\}\}/g, (_, k) => { const v = lookup(data, k); return v == null ? '' : escapeHtml(String(v)); });
  return str;
}

function renderArticle(page, WEB) {
  const site = WEB.SITE || {};
  const basePath = WEB.PATHS?.baseSearch || '/search';
  const title = page.title || (page.keyword || page.slug || '').toString().replace(/-/g, ' ').trim();
  const canonical = page.canonical || page.url || `${page.origin || ''}${basePath}/${page.slug}`;
  const q = encodeURIComponent(title);
  const imgBase = WEB.IMAGE || {}; const qk = (imgBase.queryKey || 'q'); const imgPath = imgBase.path || '/image';
  const imgSrc = `${imgPath}?${qk}=${q}`; const imgViewSrc = imgSrc;

  const data = {
    site, title, canonical, verifications: site.verifications || {},
    image: { src: imgSrc, viewSrc: imgViewSrc, w: (imgBase.article?.width)||800, h: (imgBase.article?.height)||420 },
    contentHtml: page.contentHtml || '', pasHtml: page.pasHtml || '', faqHtml: page.faqHtml || '', schemaJson: page.schemaJson || ''
  };
  return renderMustache(getTemplate(), data);
}

module.exports = { renderArticle };
