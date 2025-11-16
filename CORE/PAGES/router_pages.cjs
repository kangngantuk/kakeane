// CORE/PAGES/router_pages.cjs — placeholder email domain fix
// Replaces:
//   - support@<WEB.SITE.domain>
//   - support@{{site.domain}} / {{ WEB.SITE.domain }}
//   - any user@example.com
// Uses WEB.SITE.domain or Host header fallback.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const express = require('express');

module.exports = function pagesRouterFactory(opts = {}) {
  const router = express.Router();
  const WEB = opts.WEB || {};
  const resolveOrigin = typeof opts.resolveOrigin === 'function' ? opts.resolveOrigin : null;

  const mdDir = opts.mdDir || path.join(process.cwd(), 'PAGES');
  const templateName = opts.template || 'pages.html';
  const templateDir = opts.templateDir || path.join(process.cwd(), 'TEMPLATE');
  const cacheSeconds = Number(opts.cacheSeconds || 300);

  const defaultLang = (WEB && (WEB.LANG || WEB.lang)) || 'en';
  const defaultSiteLang = (WEB.SITE && (WEB.SITE.lang || WEB.SITE.locale)) || defaultLang;
  const defaultTimeZone = (WEB.SITE && WEB.SITE.timezone) || 'Asia/Jakarta';

  function loadTemplate() {
    const abs = path.join(templateDir, templateName);
    try { return fs.readFileSync(abs, 'utf8'); }
    catch {
      return `<!doctype html>
<html lang="{{site.lang}}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{{title}}</title>
  <meta name="description" content="{{description}}">
  <link rel="canonical" href="{{canonical}}">
  <meta name="robots" content="index,follow">
</head>
<body>
  <article>
    <h1>{{title}}</h1>
    <p class="muted">{{author.name}} — <time datetime="{{page.publishedAtISO}}">{{page.publishedAt}}</time></p>
    <div class="content">{{content}}</div>
  </article>
</body>
</html>`;
    }
  }
  const TEMPLATE_HTML = loadTemplate();

  function sanitizeSlug(slug) {
    if (typeof slug !== 'string') return null;
    if (slug.length > 200) return null;
    if (!/^[a-z0-9_-]+$/i.test(slug)) return null;
    return slug;
  }

  function mdToHtml(md) {
    let s = String(md || '');
    s = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    s = s.replace(/```([\s\S]*?)```/g, (_m, code) => `<pre><code>${code.replace(/&/g,'&amp;')}</code></pre>`);
    s = s.replace(/^######\s*(.+)$/gmi, '<h6>$1</h6>');
    s = s.replace(/^#####\s*(.+)$/gmi, '<h5>$1</h5>');
    s = s.replace(/^####\s*(.+)$/gmi, '<h4>$1</h4>');
    s = s.replace(/^###\s*(.+)$/gmi, '<h3>$1</h3>');
    s = s.replace(/^##\s*(.+)$/gmi, '<h2>$1</h2>');
    s = s.replace(/^#\s*(.+)$/gmi, '<h1>$1</h1>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="nofollow noopener" target="_blank">$1</a>');
    s = s.split(/\n{2,}/).map(p => {
      p = p.replace(/\n/g, '<br/>');
      if (/^\s*<(h\d|ul|ol|li|pre|blockquote)/i.test(p)) return p;
      return `<p>${p}</p>`;
    }).join('\n');
    return s;
  }

  function stripAllImages(htmlOrMd) {
    let s = String(htmlOrMd || '');
    s = s.replace(/!\[[^\]]*\]\([^)]+\)/g, '');
    s = s.replace(/<img\b[^>]*>/gi, '');
    s = s.replace(/<picture\b[^>]*>[\s\S]*?<\/picture>/gi, '');
    s = s.replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, '');
    s = s.replace(/\s(data-srcset|data-src|srcset|src)="[^"]*"/gi, '');
    return s;
  }

  function textOnly(s) {
    return String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function parseFrontMatter(md) {
    const str = String(md || '');
    const m = str.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!m) return { fm: {}, body: str };
    const header = m[1] || '';
    const body = str.slice(m[0].length);
    const fm = {};
    header.split(/\r?\n/).forEach(line => {
      const mm = line.match(/^\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)\s*$/);
      if (mm) fm[mm[1]] = mm[2];
    });
    return { fm, body };
  }

  function getByPath(obj, p) {
    try { return String(p).split('.').reduce((a, k) => (a && a[k] !== undefined ? a[k] : undefined), obj); }
    catch { return undefined; }
  }
  function renderWithContext(tpl, ctx) {
    return String(tpl).replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key) => {
      const v = getByPath(ctx, key);
      return (v === undefined || v === null) ? '' : String(v);
    });
  }

  function fmtHuman(dt, { locale='en', timeZone='UTC', dateStyle='medium', timeStyle='short' } = {}) {
    if (!dt) return '';
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle, timeStyle, timeZone }).format(new Date(dt));
    } catch {
      return new Date(dt).toISOString();
    }
  }
  function fmtPattern(dt, pattern='YYYY-MM-DD HH:mm', { locale='en', timeZone='UTC' } = {}) {
    try {
      const d = new Date(dt);
      const parts = new Intl.DateTimeFormat(locale, {
        timeZone, year:'numeric', month:'2-digit', day:'2-digit',
        hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false
      }).formatToParts(d).reduce((acc,p)=> (acc[p.type]=p.value, acc), {});
      return String(pattern)
        .replace(/YYYY/g, parts.year)
        .replace(/MM/g, parts.month)
        .replace(/DD/g, parts.day)
        .replace(/HH/g, parts.hour || '00')
        .replace(/mm/g, parts.minute || '00')
        .replace(/ss/g, parts.second || '00');
    } catch {
      return new Date(dt).toISOString();
    }
  }

  function computeSiteDomain(req) {
    let dom = (WEB.SITE && WEB.SITE.domain) || '';
    if (!dom) dom = (req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0];
    return (dom || '').trim().replace(/^[\s.]+|[\s.]+$/g, '');
  }

  // NEW: also replace tokens like <WEB.SITE.domain> and {{site.domain}}
  function applyDomainSubstitutions(markdown, siteDomain) {
    if (!siteDomain) return markdown;
    let dom = String(siteDomain).trim();
    dom = dom.replace(/^[a-z]+:\/\//i, ''); // strip scheme if misconfigured
    dom = dom.replace(/^[\s.]+|[\s.]+$/g, '');

    if (!/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(dom)) return markdown;

    let s = String(markdown || '');

    // Placeholder tokens (order matters: handle angle + mustache + bare token)
    s = s.replace(/<\s*WEB\.SITE\.domain\s*>/gi, dom);
    s = s.replace(/\{\{\s*(WEB\.SITE\.domain|site\.domain)\s*\}\}/gi, dom);
    s = s.replace(/\bWEB\.SITE\.domain\b/g, dom);

    // Emails using example.com → actual domain
    s = s.replace(/(mailto:\s*[A-Za-z0-9._%+-]+)@example\.com\b/gi, `$1@${dom}`);
    s = s.replace(/([A-Za-z0-9._%+-]+)@example\.com\b/gi, (_m, user) => `${user}@${dom}`);

    // Emails that may now include the substituted token already handled above (e.g., support@<WEB.SITE.domain>)
    // nothing more to do

    return s;
  }

  function getOrigin(req) {
    if (resolveOrigin) { try { const o = resolveOrigin(req); if (o) return o; } catch {} }
    const protoCfg = (WEB && WEB.SERVER && WEB.SERVER.protocol) || 'auto';
    const proto = protoCfg === 'auto' ? (req.headers['x-forwarded-proto'] || req.protocol) : protoCfg;
    const host  = req.headers['x-forwarded-host'] || req.headers.host;
    return `${proto}://${host}`.replace(/\/+$/, '');
  }

  router.use((req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noimageindex');
    const cspPieces = [
      "default-src 'self'",
  "img-src 'self' data:",           // biar avatar SVG data: & gambar lokal bisa tampil
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'"
    ];
    if (!res.getHeader('Content-Security-Policy')) {
      res.setHeader('Content-Security-Policy', cspPieces.join('; '));
    }
    next();
  });

  router.get('/:slug', async (req, res, next) => {
    try {
      const rawSlug = req.params.slug;
      const slug = sanitizeSlug(rawSlug);
      if (!slug) return res.status(400).type('text/plain').send('Bad slug');

      const fileAbs = path.join(mdDir, slug + '.md');
      if (!fs.existsSync(fileAbs)) return next();

      const siteDomain = computeSiteDomain(req);

      let mdRaw = fs.readFileSync(fileAbs, 'utf8');
      const { fm, body } = parseFrontMatter(mdRaw);
      const bodyWithDomain = applyDomainSubstitutions(body, siteDomain);

      let md = bodyWithDomain;
      md = stripAllImages(md);
      const html = mdToHtml(md);

      const origin = getOrigin(req);
      const canonical = origin + req.baseUrl + '/' + slug;

      const h1 = md.match(/^#\s*(.+)$/m);
      const title = (h1 && h1[1]) ? h1[1] : slug.replace(/[-_]/g, ' ');
      const desc = textOnly(html).slice(0, 200);

      const siteName =
        (WEB.SITE && WEB.SITE.name) ||
        (WEB.SEO && (WEB.SEO.siteName || WEB.SEO.site)) ||
        siteDomain || '';

      const siteLang =
        fm['lang'] ||
        (WEB.SITE && (WEB.SITE.lang || WEB.SITE.locale)) ||
        defaultSiteLang ||
        defaultLang;

      const timeZone =
        fm['timezone'] ||
        (WEB.SITE && WEB.SITE.timezone) ||
        defaultTimeZone;

      let authorName =
        (fm['author.name']) ||
        fm['authorName'] ||
        fm['author'] ||
        (WEB.AUTHOR && (WEB.AUTHOR.name || (typeof WEB.AUTHOR === 'string' ? WEB.AUTHOR : ''))) ||
        (WEB.SEO && (WEB.SEO.author || WEB.SEO.authorName)) ||
        (WEB.SITE && WEB.SITE.author) || '';

      const st = fs.statSync(fileAbs);
      const dtPub = fm['publishedAt'] ? new Date(fm['publishedAt']) : new Date(st.birthtime || st.ctime || st.mtime);
      const dtMod = fm['modifiedAt'] ? new Date(fm['modifiedAt'])   : new Date(st.mtime);

      const publishedAtISO    = dtPub.toISOString();
      const modifiedAtISO     = dtMod.toISOString();
      const publishedAtHuman  = fmtHuman(dtPub, { locale: siteLang, timeZone, dateStyle:'medium', timeStyle:'short' });
      const publishedAtHumanYMD = fmtPattern(dtPub, 'YYYY/MM/DD', { locale: siteLang, timeZone });

      const ctx = {
        title,
        content: html,
        description: desc,
        canonical,
        lang: siteLang,
        site: {
          name: siteName,
          lang: siteLang,
          author: (WEB.SITE && WEB.SITE.author) || '',
          domain: siteDomain
        },
        author: { name: authorName },
        page: {
          slug,
          url: canonical,
          publishedAtISO,
          modifiedAtISO,
          publishedAt: publishedAtHuman,
          publishedAtYMD: publishedAtHumanYMD
        }
      };

      let tpl = TEMPLATE_HTML.replace(/<(meta|link)[^>]+(og:image|twitter:image)[^>]*>/gi, '');
      const pageHtml = renderWithContext(tpl, ctx);

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const gz = zlib.gzipSync(Buffer.from(pageHtml, 'utf8'));
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      return res.send(gz);
    } catch (e) {
      return next(e);
    }
  });

  return router;
};
