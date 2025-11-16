'use strict';
const path = require('path');
const { open } = require('lmdb');

function ttlToMs(rule){
  if (rule.ttlMs) return rule.ttlMs;
  if (rule.ttlMinutes) return rule.ttlMinutes*60*1000;
  if (rule.ttlHours) return rule.ttlHours*60*60*1000;
  if (rule.ttlDays) return rule.ttlDays*24*60*60*1000;
  return 0;
}

function shouldSkipKey(key, excludePrefixes){
  if (!excludePrefixes || !excludePrefixes.length) return false;
  for (const p of excludePrefixes){
    if (key.startsWith(p)) return true;
  }
  return false;
}

async function purgeByRules({ lmdbPath, rules, excludePrefixes=[], maxDeletesPerRun=50000, dryRun=true, logger=console }){
  const db = open({ path: path.resolve(lmdbPath), compression: false, dupSort: false, noMemInit: true });
  const now = Date.now();
  let totalChecked = 0, totalDeleted = 0, totalExpired = 0;

  for (const rule of (rules||[])){
    const ttlMs = ttlToMs(rule);
    if (!ttlMs) continue;
    const start = rule.prefix || '';
    const end = start ? start + '\\xff' : undefined;
    const range = db.getRange({ start, end });
    for (const { key, value } of range){
      totalChecked++;
      if (shouldSkipKey(key, excludePrefixes)) continue;

      // Try to find timestamp in value (JSON) or key digits
      let ts = null;
      try{
        if (typeof value === 'string' && (value.startsWith('{') || value.startsWith('['))){
          const obj = JSON.parse(value);
          const c = ['ts','_ts','createdAt','updatedAt','time','date','lastSeen'];
          for (const k of c){
            const v = obj[k];
            if (!v) continue;
            if (typeof v === 'number') { ts = v; break; }
            const n = Number(v);
            if (!Number.isNaN(n) && n > 1000000000) { ts = n; break; }
            const d = Date.parse(v);
            if (!Number.isNaN(d)) { ts = d; break; }
          }
        }
      }catch(_){}
      if (!ts){
        const m = (''+key).match(/(\\d{10,13})$/);
        if (m){
          const n = Number(m[1]);
          if (!Number.isNaN(n)) ts = (n < 1e12) ? (n*1000) : n;
        }
      }
      if (!ts) continue;

      const tsMs = ts < 1e12 ? ts*1000 : ts;
      if ((now - tsMs) > ttlMs){
        totalExpired++;
        if (!dryRun && totalDeleted < maxDeletesPerRun){
          try{
            db.remove(key);
            totalDeleted++;
          }catch(e){
            logger.warn(`[janitor] remove failed key=${key}:`, e && e.message);
          }
        }
        if (totalDeleted >= maxDeletesPerRun) break;
      }
    }
  }
  db.close();
  return { totalChecked, totalExpired, totalDeleted, now };
}

module.exports = { purgeByRules };
