// CONFIG/TRENDS.js — single-country Trends config (with news fallback switch)
module.exports = {
  enabled: true,
  perDay: 60,
  postingHours: "00:00-23:59",
  cacheHours: 3,

  // === Negara & Bahasa ===
  geo: "US",        // contoh
  hl: "en-US",      // gunakan locale lengkap; atau "auto" biar patch pilih

  // Google Daily Trending Searches
  type: "daily",
  maxItems: 80,

  // Naturalize judul/slug
  naturalize: true,
  maxSlugLen: 70,

  // Dedupe & transform
  dedupe: "slug",
  prefix: "",
  suffix: "",

  // Fallback tambahan (opsional)
  allowNewsFallback: true,  // jika Trends 404, pakai Google News RSS sebagai cadangan

  blacklist: [],
  whitelist: []
};
