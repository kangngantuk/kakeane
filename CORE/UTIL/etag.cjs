'use strict';
const crypto = require('crypto');

// Simple bot detector (case-insensitive)
const BOT_RE = /(googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|semrush|ahrefs|mj12bot|screaming\s*frog|petalbot|sogou|applebot|facebot|linkedinbot|twitterbot|discordbot|telegrambot|bytespider|dataprovider|seekport|dotbot)/i;

function isBot(req){
  const ua = req && req.headers ? (req.headers['user-agent'] || '') : '';
  return BOT_RE.test(ua);
}

// Create a deterministic, strong ETag from a string/object
function makeETagFrom(payload){
  const s = (payload === null || payload === undefined)
    ? ''
    : (typeof payload === 'string' || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload));
  const h = crypto.createHash('sha1').update(s).digest('hex');
  // strong ETag format: "hex"
  return '"' + h + '"';
}

// Send 304 for bots only if validators match; also sets headers for bots.
function sendConditionalIfBot(req, res, opts = {}){
  const { etag, lastModified } = opts;
  const bot = isBot(req);
  if (bot && etag) res.setHeader('ETag', etag);
  if (bot && lastModified) {
    const dt = (lastModified instanceof Date) ? lastModified : new Date(lastModified);
    res.setHeader('Last-Modified', dt.toUTCString());
  }
  if (!bot) return false;

  const inm = req.headers['if-none-match'];
  const ims = req.headers['if-modified-since'];
  if (inm && etag) {
    // Compare strong validators ignoring optional W/ prefix on client
    const clean = String(inm).replace(/^W\//, '').trim();
    const ce = String(etag).replace(/^W\//, '').trim();
    if (clean === ce) { res.status(304).end(); return true; }
  }
  if (ims && lastModified) {
    const imsTime = Date.parse(ims);
    const lmTime = (lastModified instanceof Date) ? lastModified.getTime() : Date.parse(lastModified);
    if (Number.isFinite(imsTime) && Number.isFinite(lmTime) && imsTime >= lmTime) {
      res.status(304).end(); return true;
    }
  }
  return false;
}

module.exports = { isBot, makeETagFrom, sendConditionalIfBot };
