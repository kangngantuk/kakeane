// app.js "" with homepage mount + clean listen log
const express = require('express');
const compression = require('compression');
const path = require('path');
const WEB = require('./CONFIG/WEB.js');
const { resolveOrigin } = require('./CORE/UTIL/origin.cjs');
const homeRouter = require('./CORE/AGC/router_home.cjs');
const agcRouter = require('./CORE/AGC/router.cjs');
const newsSitemap = require('./CORE/SITEMAP/news.router.cjs');
const favicon = require('./CORE/UTIL/favicon.cjs');
const { slugify } = require('./CORE/UTIL/slug.cjs');
const basicSitemap = require('./CORE/SITEMAP/basic.router.cjs');

// IndexNow (flexible base path)
const initIndexNow = require('./CORE/INDEXNOW/indexnow.router.cjs');
const startIndexNowAuto = require('./CORE/INDEXNOW/indexnow.autorun.cjs');

const app = express();
const botGuard = require('./CORE/MW/bot_guard.cjs');

// trust proxy & gzip remain as-is
if (WEB.SERVER && WEB.SERVER.trustProxy) app.set('trust proxy', true);
if (WEB.HTTP && WEB.HTTP.gzip) app.use(compression());

// --- Robots from static file with config substitution (ABSOLUTE URL) ---
app.get(WEB.PATHS.robotsPath || '/robots.txt', (req, res) => {
  try {
    const WWW_DIR = (WEB.PATHS && WEB.PATHS.wwwDir) || (WEB.STATIC && WEB.STATIC.wwwDir) || 'WWW';
    const file = require('path').join(process.cwd(), WWW_DIR, 'robots.txt');
    const raw = require('fs').readFileSync(file, 'utf8');

    const seo = WEB.SEO || {};
    const smName = (seo.sitemapName || 'sitemap').replace(/\.xml$/i, '');
    const sitemapPath = '/' + smName + '.xml';

    // Build absolute origin
    let origin = '';
    try { if (typeof resolveOrigin === 'function') origin = resolveOrigin(req) || ''; } catch {}
    if (!origin) {
      const proto = (WEB.SERVER && WEB.SERVER.protocol === 'auto')
        ? (req.headers['x-forwarded-proto'] || req.protocol)
        : ((WEB.SERVER && WEB.SERVER.protocol) || 'http');
      const host  = req.headers['x-forwarded-host'] || req.headers.host || '';
      origin = (proto + '://' + host).replace(/\/+$/,'');
    }
    const sitemapUrl = origin + sitemapPath;

    const out = String(raw || '')
      .replace(/\{\{\s*SITEMAP_URL\s*\}\}/g, sitemapUrl)
      .replace(/\{\{\s*SITEMAP_PATH\s*\}\}/g, sitemapPath)
      .replace(/\/\<WEB\.SEO\.sitemapName\>\.xml/g, sitemapPath)
      .replace(/\<WEB\.SEO\.sitemapName\>/g, smName);

    res.type('text/plain').send(out);
  } catch (e) {
    // Fallback absolute
    const seo = WEB.SEO || {};
    const smName = (seo.sitemapName || 'sitemap').replace(/\.xml$/i, '');
    const sitemapPath = '/' + smName + '.xml';
    let origin = '';
    try { if (typeof resolveOrigin === 'function') origin = resolveOrigin(req) || ''; } catch {}
    if (!origin) {
      const proto = (WEB.SERVER && WEB.SERVER.protocol === 'auto')
        ? (req.headers['x-forwarded-proto'] || req.protocol)
        : ((WEB.SERVER && WEB.SERVER.protocol) || 'http');
      const host  = req.headers['x-forwarded-host'] || req.headers.host || '';
      origin = (proto + '://' + host).replace(/\/+$/,'');
    }
    const sitemapUrl = origin + sitemapPath;
    res.type('text/plain').send(['User-agent: *','Allow: /',`Sitemap: ${sitemapUrl}`].join('\n') + '\n');
  }
});

// healthz & robots
app.get(WEB.PATHS.healthPath, (req, res) => res.type('text/plain').send('ok'));
app.get(WEB.PATHS.robotsPath, (req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    `Sitemap: ${resolveOrigin(req)}/${(WEB.SEO && WEB.SEO.sitemapName) || 'sitemap'}.xml`
  ].join('\n'));
});
app.get('/favicon.ico', favicon);

// === SERVE SEMUA FILE DI FOLDER WWW (tanpa maxAge) ===
const WWW_DIR  = (WEB.PATHS && WEB.PATHS.wwwDir) || (WEB.STATIC && WEB.STATIC.wwwDir) || 'WWW';
const WWW_PATH = path.resolve(process.cwd(), WWW_DIR);
// semua item di WWW/* bisa diakses langsung via root path
app.use('/', express.static(WWW_PATH, { index: false }));
// === END WWW STATIC ===

// === IndexNow mount & autorun (endpoints + scheduler) ===
const indexNow = initIndexNow({ WEB, resolveOrigin });
app.use(indexNow);               // endpoint: /__indexnow/status, /__indexnow/push
indexNow.attachKeyRoute(app);    // serve /<KEY>.txt di root
startIndexNowAuto({ WEB, resolveOrigin, indexNow }); // scheduler harian
// === End IndexNow mount ===

// --- Permalink alias: redirect "/<term>" (single segment) => "<baseSearch>/<slug>"
app.use(function permalinkAlias(req, res, next){
  try {
    const base = (WEB.PATHS && WEB.PATHS.baseSearch) || '/search';
    const p = req.path || '/';
    // allow-list: skip if hitting known prefixes or files
    const skip = [
      base,
      (WEB.PATHS && WEB.PATHS.robotsPath) || '/robots.txt',
      (WEB.PATHS && WEB.PATHS.healthPath) || '/healthz',
      '/favicon.ico'
    ];
    const skipRegex = [/^\/sitemap(\b|[-_])/, /^\/image\b/, /^\/__/, /^\/page(\b|\/)/, /^\/assets\b/, /^\/static\b/, /\.[a-zA-Z0-9]{2,4}$/];
    if (skip.some(s => p.startsWith(s)) || skipRegex.some(rx => rx.test(p))) return next();
    if (!p || p === '/') return next();
    // only single-segment path is eligible
    if (p.indexOf('/', 1) !== -1) return next();

    const seg = decodeURIComponent(p.slice(1));
    const desired = slugify(seg);
    if (!desired) return next();
    // already looks like base/<slug>? let router handle it
    if (p.startsWith(base + '/')) return next();
    return res.redirect(301, base + '/' + desired);
  } catch { return next(); }
});

// ====== PATCH FOR 403 (Webmaster) ======
// gunakan botGuard yang sudah dideklarasikan di atas
const botGuardMw = botGuard({
  protectedPrefixes: [ (WEB.PATHS && WEB.PATHS.baseSearch) || '/search', '/image' ],
  allowGoodBots: true,
  verifyGoodBots: true,
  blockEmptyUA: true,
  denyIPs: [],
  onDnsErrorForGoodBots: 'soft' // <-- softened
});

app.use((req, res, next) => {
  const m = req.method;
  const p = req.path || '/';
  if ((m === 'GET' || m === 'HEAD') &&
      (/^\/robots\.txt$/i.test(p) || /^\/sitemap.*\.xml$/i.test(p) || p === '/')) {
    // bypass botGuard for critical crawl paths
    return next();
  }
  return botGuardMw(req, res, next);
});
// ====== END PATCH ======

// ===== Mount Basic (Non-News) Sitemap — do not duplicate =====
app.use(basicSitemap({ WEB, resolveOrigin }));

// routers
app.use('/', homeRouter);   // <-- mount homepage '/'
app.use(newsSitemap);
// [MOUNT:PAGES] (use lowercase 'pages' directory)
app.use('/pages', require('./CORE/PAGES/router_pages.cjs')({
  WEB,
  resolveOrigin,
  mdDir: 'pages' // <= lowercase directory
}));

app.use(agcRouter);         // /search/* and /image

const port = Number(WEB.SERVER && WEB.SERVER.port || 9001);
// Clean log (no hardcoded localhost/base path)
app.listen(port, () => console.log('listening on :' + port));
