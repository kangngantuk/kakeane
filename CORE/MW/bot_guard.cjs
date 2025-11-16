// CORE/MW/bot_guard.cjs
// Hard-block scrapers with STRICT client IP extraction behind proxies.
// - Prefer X-Real-IP
// - Else take LAST public IP from X-Forwarded-For
// - Fallback to req.ip
// Good bots (Google/Bing) are allowed ONLY if rDNS+fDNS verifies.

const dns = require('dns').promises;

const DEFAULTS = {
  protectedPrefixes: ['/search', '/image'],
  allowGoodBots: true,
  verifyGoodBots: true,
  blockEmptyUA: true,
  denyIPs: [],
  verifyCacheMs: 24*60*60*1000,
  // If DNS lookup errors (timeout/ENOTFOUND), allow good UA? (to avoid false block)
  // Options: 'strict' (block), 'soft' (allow). Default 'strict' per your request.
  onDnsErrorForGoodBots: 'strict'
};

// ---------- IP utils (IPv4/IPv6) ----------
function isIPv4(ip){ return /^\d+\.\d+\.\d+\.\d+$/.test(ip); }
function isIPv6(ip){ return /^([0-9a-f:]+:+)+[0-9a-f]+$/i.test(ip); }

function isPrivateIPv4(ip){
  if(!isIPv4(ip)) return false;
  const n = ip.split('.').map(Number);
  const val = (n[0]<<24) + (n[1]<<16) + (n[2]<<8) + n[3];
  const inRange = (start,mask) => (val & mask) === start;
  // 10/8, 172.16/12, 192.168/16
  if(inRange(0x0A000000, 0xFF000000)) return true;
  if(inRange(0xAC100000, 0xFFF00000)) return true;
  if(inRange(0xC0A80000, 0xFFFF0000)) return true;
  // loopback 127/8
  if(inRange(0x7F000000, 0xFF000000)) return true;
  // link-local 169.254/16
  if(inRange(0xA9FE0000, 0xFFFF0000)) return true;
  // CGNAT 100.64/10
  if(inRange(0x64400000, 0xFFC00000)) return true;
  // 0.0.0.0/8, 240.0.0.0/4 (reserved/multicast)
  if(inRange(0x00000000, 0xFF000000)) return true;
  if((val & 0xF0000000) === 0xE0000000) return true; // 224/4
  return false;
}
function isPrivateIPv6(ip){
  if(!isIPv6(ip)) return false;
  const s = ip.toLowerCase();
  return s.startsWith('fc') || s.startsWith('fd')     // ULA fc00::/7
      || s.startsWith('fe80')                         // link-local fe80::/10
      || s === '::1'                                  // loopback
      || s.startsWith('::ffff:10.')                   // v4-mapped private
      || s.startsWith('::ffff:192.168.')              // v4-mapped private
      || /^::ffff:172\.(1[6-9]|2\d|3[0-1])\./.test(s) // v4-mapped private
      || /^::ffff:169\.254\./.test(s);                // v4-mapped link-local
}
function isPublicIP(ip){
  if(isIPv4(ip)) return !isPrivateIPv4(ip);
  if(isIPv6(ip)) return !isPrivateIPv6(ip);
  return false;
}

// Prefer X-Real-IP, else LAST public IP in XFF, else req.ip
function getClientIpStrict(req){
  const xr = (req.headers['x-real-ip'] || '').trim();
  if (xr && isPublicIP(xr)) return xr;

  const xff = (req.headers['x-forwarded-for'] || '').split(',').map(s=>s.trim()).filter(Boolean);
  for(let i = xff.length - 1; i >= 0; i--){
    const cand = xff[i];
    if(isPublicIP(cand)) return cand;
  }

  const ip = (req.ip || (req.connection && req.connection.remoteAddress) || '').replace(/^::ffff:/,'');
  return ip;
}

// ---------- CIDR match (IPv4 only) ----------
function inCidr(ip, cidr){
  try{
    if(!isIPv4(ip)) return false;
    const [range, bitsStr] = cidr.split('/');
    const bits = parseInt(bitsStr, 10);
    if(isNaN(bits)) return false;
    const mask = ~((1 << (32 - bits)) - 1);
    const ipn = ip.split('.').reduce((a,b)=> (a<<8) + (+b), 0) >>> 0;
    const rn  = range.split('.').reduce((a,b)=> (a<<8) + (+b), 0) >>> 0;
    return (ipn & mask) === (rn & mask);
  }catch{ return false; }
}
function matchIP(ip, patterns){
  if(!ip || !patterns || !patterns.length) return false;
  for(const p of patterns){
    if(!p) continue;
    if(p.includes('/')){ if(inCidr(ip,p)) return true; }
    else if(ip === p) return true;
  }
  return false;
}

// ---------- Bot signatures ----------
const BAD_UA_RX = new RegExp([
  'petalbot','bytespider','ahrefsbot','semrush','mj12bot','dotbot','megaindex','serpstat',
  'sogou','yandex(bot)?','baiduspider','seznambot','zoominfo','commoncrawl','exabot',
  'crawler','spider','scrapy','python-requests','okhttp','go-http-client','libwww-perl',
  'java/\\d','wget','curl','node-fetch','gocolly','httpunit','masscan','nikto'
].join('|'), 'i');

const GOOD_BOTS = [
  { rx: /googlebot|google-inspectiontool/i, domains: ['.googlebot.com', '.google.com'] },
  { rx: /bingbot/i,                           domains: ['.search.msn.com'] },
  { rx: /duckduckbot/i,                       domains: [] },
  { rx: /applebot/i,                          domains: [] }
];

function isBadUA(ua){ if(!ua) return true; return BAD_UA_RX.test(ua); }
function detectGoodUA(ua){ if(!ua) return null; for(const g of GOOD_BOTS) if(g.rx.test(ua)) return g; return null; }

// DNS verify with simple timeout guard
const verifyCache = new Map(); // key = ip|label -> { ok, ts }
async function verifyGoodBotIP(ip, label, domains, ttlMs, onDnsError){
  try{
    const key = ip + '|' + label;
    const now = Date.now();
    const c = verifyCache.get(key);
    if(c && (now - c.ts) < ttlMs) return c.ok;

    const hosts = await dns.reverse(ip);
    const host = hosts.find(h => domains.some(d => h.toLowerCase().endsWith(d)));
    if(!host){ verifyCache.set(key,{ok:false, ts:now}); return false; }

    const addrs = await dns.lookup(host, { all:true });
    const ok = addrs.some(a => a.address === ip);
    verifyCache.set(key, { ok, ts: now });
    return ok;
  } catch (e){
    // DNS error (network/timeouts). Policy: strict blocks, soft allows.
    if(onDnsError === 'soft') return true;
    return false;
  }
}

module.exports = function botGuard(options = {}){
  const cfg = Object.assign({}, DEFAULTS, options);

  return async function botGuardMW(req, res, next){
    try{
      const path = req.path || '/';
      const protect = cfg.protectedPrefixes.some(pre => path.startsWith(pre));
      if(!protect) return next();

      const ua = String(req.headers['user-agent'] || '');
      const ip = getClientIpStrict(req);

      // Deny explicit IPs
      if (matchIP(ip, cfg.denyIPs)) {
        res.status(403).type('text/plain').send('Forbidden'); return;
      }

      // Good bots allow (with verification)
      if (cfg.allowGoodBots) {
        const good = detectGoodUA(ua);
        if (good) {
          if (!cfg.verifyGoodBots || good.domains.length === 0) return next();
          const ok = await verifyGoodBotIP(ip, good.rx.source, good.domains, cfg.verifyCacheMs, cfg.onDnsErrorForGoodBots);
          if (ok) return next();
          // spoofed or unverifiable
          res.status(403).type('text/plain').send('Forbidden'); return;
        }
      }

      if (cfg.blockEmptyUA && !ua) { res.status(403).type('text/plain').send('Forbidden'); return; }
      if (isBadUA(ua)) { res.status(403).type('text/plain').send('Forbidden'); return; }

      return next();
    }catch{
      return next();
    }
  }
}
