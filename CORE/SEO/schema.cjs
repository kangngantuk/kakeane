'use strict';
const WEB = require('../../CONFIG/WEB.js');

function safeJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function asScript(objOrArray) {
  const json = Array.isArray(objOrArray) ? safeJson(objOrArray) : safeJson([objOrArray]);
  return `<script type="application/ld+json">${json}</script>`;
}

function capTitle(s) {
  return String(s||'').replace(/\p{L}+/gu, w => w[0].toUpperCase() + w.slice(1));
}

/**
 * Build 3 schema:
 *  - FAQPage (dari built.faqs)
 *  - BreadcrumbList (3 item: Home → base_path (link ke canonical) → Title (tanpa link))
 *  - NewsArticle (author.url = canonical, author.image = /favicon.ico)
 */
function buildArticleSchemas({
  term,
  canonical,
  origin,
  faqs = [],
  imageUrl,
  description = '',
  publishedISO,
  modifiedISO,
  basePath = '/search',
  site = WEB.SITE,
}) {
  const lang = (site && site.lang) || 'id';
  const siteName = (site && site.name) || 'Example AGC';
  const authorName = (site && site.author) || 'Site Owner';
  const favicon = `${origin}/favicon.ico`;
  const newsTitle = capTitle(term || '');

  // FAQPage
  const faqEntities = (faqs || []).map(f => ({
    '@type': 'Question',
    name: String(f.q || '').trim(),
    acceptedAnswer: { '@type': 'Answer', text: String(f.a || '').trim() }
  })).filter(x => x.name && x.acceptedAnswer && x.acceptedAnswer.text);

  const faqJson = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqEntities
  };

  // Breadcrumb (3 item)
  const baseName = String(basePath || '/search').replace(/^\//, '') || 'search';
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: siteName, item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: baseName, item: canonical },
      { '@type': 'ListItem', position: 3, name: newsTitle }
    ]
  };

  // NewsArticle
  const news = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: newsTitle,
    mainEntityOfPage: canonical,
    datePublished: publishedISO,
    dateModified: modifiedISO || publishedISO,
    inLanguage: lang,
    image: imageUrl ? [imageUrl] : undefined,
    thumbnailUrl: imageUrl || undefined,
    description: description || newsTitle,
    author: {
      '@type': 'Person',
      name: authorName,
      url: canonical,             // url author = canonical
      image: favicon              // photo author = favicon
    },
    publisher: {
      '@type': 'Organization',
      name: siteName,
      logo: {
        '@type': 'ImageObject',
        url: favicon
      }
    }
  };

  const all = [news, breadcrumb];
  if (faqEntities.length) all.push(faqJson);

  return {
    faq: faqJson,
    breadcrumb,
    news,
    all,
    toScriptAll: () => asScript(all),
    toScriptFAQ: () => asScript(faqJson),
    toScriptBreadcrumb: () => asScript(breadcrumb),
    toScriptNews: () => asScript(news),
    toJsonAll: () => safeJson(all),
    toJsonFAQ: () => safeJson(faqJson),
    toJsonBreadcrumb: () => safeJson(breadcrumb),
    toJsonNews: () => safeJson(news),
  };
}

module.exports = { buildArticleSchemas, asScript, safeJson, capTitle };
