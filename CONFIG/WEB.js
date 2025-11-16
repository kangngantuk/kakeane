// CONFIG/WEB.js — Production behind Nginx Proxy Manager
// Domain (apex only): hotels.australian.com
const path = require('path');

const WEB = {
  SITE: {
    name: 'TESTING JOS GANDOS',
    tagline: 'Auto content from DDG',
    description: 'Auto-generated content from DuckDuckGo top results',
    author: 'Gombloh',
    keywords: 'info,topics',
    verifications: { google: '', bing: '', yandex: '', baidu: '' },
    lang: 'en',
    domain: 'hotels.australian.com'
  },

  SERVER: {
    protocol: 'auto',
    port: 2255,                        // sesuaikan per project
    trustProxy: true,
    primaryHost: 'hotels.australian.com',
    allowedHosts: ['hotels.australian.com'],  // ← apex only, tanpa www

    // >>> Tambahkan untuk autorun IndexNow (origin tanpa req)
    externalProtocol: 'https',
    externalHost: 'hotels.australian.com'
  },

  TIME: { timezone: 'Asia/Jakarta' },

  PATHS: {
    baseSearch: '/news',
    robotsPath: '/robots.txt',
    healthPath: '/healthz',
    wwwDir: 'WWW'
  },

  SLUG: {
    separator: '-',
    maxLength: 70,
    lowercase: true,
    normalize: 'NFKC',
    transliterate: false,
    stripPunct: true
  },

  AGC: {
    serpLimit: 20,
    toppageMax: 10,
    fetchConcurrency: 4,
    timeoutSerpMs: 1500,
    timeoutPageMs: 1800,
    userAgent: 'Mozilla/5.0 (AGC)',
    renderMode: 'summarize',
    targetWords: 1500,
    region: 'wt-wt',
    blacklistHosts: []
  },

  ARTICLE: {
    immutable: true,
    internalLinks: { enabled: true, totalCount: 5, source: 'db', label: '' }
  },

  IMAGE: {
    path: '/image',
    queryKey: 'q',
    format: 'png',
    original: { width: 1200, height: 630 },
    article:  { width: 800,  height: 420 },
    view:     { width: 1200, height: 630 },
    text: {
      align: 'center',
      fontFamily: 'sans-serif',
      fontWeight: 'bold',
      fontSize: 36,
      lineHeight: 44,
      maxLines: 5,
      color: '#fff',
      padding: 20
    }
  },

  LMDB: {
    path: path.join(process.cwd(), 'RUNTIME/AGC/DB'),
    mapSizeGB: 2,
    compress: true
  },

  TTL: {
    serpHours: 24,
    pageDays: 7,
    articleHours: 48,
    microcacheSec: 3
  },

  BADWORD: {
    file: 'DATA/badword.txt',
    boundary: true,
    minLen: 1,
    whitelist: [],
    action: '404',
    target: '',
    httpCode: 302,
    debug: true,
    applyTo: 'keyword'
  },

  INJECT: {
    enable: true,
    mode: 'eager',		// eager atau lazy
    perDay: 100,
    postingHours: '00:00-23:59',
    distribution: 'even',
    sourceFile: path.join(__dirname, '..', 'DATA', 'keywords.txt'),
    autogrow: false,
    strictBadword: true
  },

  REWRITE: {
    enable: false,
    provider: 'gemini',
    model: '',
    temperature: 0.3,
    maxTokens: 4096,
    mode: 'summarize',
    lang: 'id',
    templateDir: 'TEMPLATE/REWRITE'
  },

  SEO: {
    canonical: 'auto',
    sitemapName: 'sitemap-news',
    jsonLd: true,
    openGraph: true,
    twitterCard: true,
    news: {
      enabled: true,
      prefix: 'news-sitemap',
      maxUrlsPerFile: 500,
      keepDays: 2
    }
  },

  FAVICON: { mode: 'dynamic', persist: true },

  HTTP: {
    gzip: true,
    etag: true,
    cacheControl: 'public, max-age=0, must-revalidate',
    botConditional304: true
  },

  TITLE: { mode: 'title' }
};

// [MOUNT:JANITOR] --- begin
WEB.JANITOR = WEB.JANITOR || {
  enabled: true,
  dryRun: false,                 // start safe: log-only
  intervalMinutes: 10,          // sentinel loop
  cooldownHours: 12,            // avoid re-trigger flood
  debounceMinutes: 10,          // avoid noisy flaps
  schedule: "03:30 Asia/Jakarta",
  trigger: {
    onLMDBFileSize: true,
    targets: [
      { name: "agc-db", path: "RUNTIME/AGC/DB/data.mdb", minGB: 1.5 }
    ]
  },
  purge: {
    rules: [
      { prefix: "serp|",         ttlHours: 24 },
      { prefix: "page|",         ttlDays: 7  },
      { prefix: "article|meta|", ttlHours: 48 }
    ],
    limits: { maxDeletesPerRun: 50000 }
  },
  fs: { enableTempCleanup: false, tempDays: 7, enableLogCleanup: false, logDays: 14 }
};
// [MOUNT:JANITOR] --- end

// === ADS configuration (mounted) ===
WEB.ADS = {
  enabled: true,
  sticky: { enabled: true, htmlFile: 'CONFIG/ADS/ads-sticky.html' },
  content: { enabled: true, paragraphIndex: 1, float: 'right', htmlFile: 'CONFIG/ADS/ads-content.html' }
};

// [MOUNT:WWW+INDEXNOW] --- begin
WEB.PATHS = WEB.PATHS || {};
WEB.PATHS.wwwDir = WEB.PATHS.wwwDir || 'WWW';

WEB.INDEXNOW = WEB.INDEXNOW || {
  enabled: true,
  key: '15ca41854b844c42acab4b0bbe6ccf5c',
  keyFileDir: 'WWW',

  // Hub (default). Bisa ganti ke 'https://www.bing.com/indexnow'
  endpoint: 'https://api.indexnow.org/indexnow',

  // Digunakan untuk payload IndexNow (host tanpa protokol)
  siteHost: 'hotels.australian.com',

  // Limit per-run untuk autorun/push
  limitPerRun: 2000
};
// [MOUNT:WWW+INDEXNOW] --- end

module.exports = WEB;
