const WEB = require('../../CONFIG/WEB.js');
function resolveOrigin(req) {
  const trust = WEB.SERVER.trustProxy !== false;
  const xfProto = trust && (req.headers['x-forwarded-proto'] || '').toString();
  const xfHost = trust && (req.headers['x-forwarded-host'] || '').toString();
  const protoConfigured = WEB.SERVER.protocol;
  const proto = (protoConfigured === 'auto')
    ? (xfProto || req.protocol || 'http')
    : protoConfigured;
  const host = xfHost || req.headers.host;
  return `${proto}://${host}`;
}
module.exports = { resolveOrigin };
