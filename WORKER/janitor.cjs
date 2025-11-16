'use strict';
/**
 * JANITOR worker (PM2 fork)
 */
const path = require('path');
const { getFileSizeGB } = require('../CORE/JANITOR/lib/size_check.cjs');
const { purgeByRules } = require('../CORE/JANITOR/lib/purge_lmdb.cjs');
const { nowIso, writeJsonSync, readJsonSafe, sleep } = require('../CORE/JANITOR/lib/util.cjs');

const WEB = require('../CONFIG/WEB.js'); // [MOUNT:JANITOR]
const CWD = process.cwd();

const CFG = WEB.JANITOR || {};
const DRY_RUN = CFG.dryRun !== false;
const STATE_FILE = path.resolve(CWD, 'RUNTIME/JANITOR/state.json');

function getTargets(){
  const t = (CFG.trigger && CFG.trigger.targets) || [];
  return t.map(x => ({
    name: x.name || 'lmdb',
    file: path.resolve(CWD, x.path || 'RUNTIME/AGC/DB/data.mdb'),
    minGB: Number(x.minGB) || 1.0
  }));
}

function shouldTriggerBySize(){
  if (!CFG.trigger || CFG.trigger.onLMDBFileSize === false) return null;
  const targets = getTargets();
  const hit = [];
  for (const t of targets){
    const sz = getFileSizeGB(t.file);
    if (sz < 0) continue;
    if (sz >= t.minGB) hit.push({ ...t, sizeGB: sz });
  }
  return hit.length ? hit : null;
}

function withinCooldown(state){
  const cdH = Number(CFG.cooldownHours) || 0;
  if (!cdH) return false;
  const last = state && state.lastRunTs;
  if (!last) return false;
  const diffH = (Date.now() - last) / 3600000;
  return diffH < cdH;
}

function withinDebounce(state){
  const dbM = Number(CFG.debounceMinutes) || 0;
  if (!dbM) return false;
  const last = state && state.lastCheckTs;
  if (!last) return false;
  const diffM = (Date.now() - last) / 60000;
  return diffM < dbM;
}

async function runOnce(){
  const state = readJsonSafe(STATE_FILE, {});
  state.lastCheckTs = Date.now();

  if (withinDebounce(state)){
    console.log(`[janitor] debounce active; skip check.`);
    writeJsonSync(STATE_FILE, state);
    return;
  }
  if (withinCooldown(state)){
    console.log(`[janitor] cooldown active; skip run.`);
    writeJsonSync(STATE_FILE, state);
    return;
  }

  const hits = shouldTriggerBySize();
  if (!hits){
    console.log(`[janitor] size trigger not met.`);
    writeJsonSync(STATE_FILE, state);
    return;
  }

  console.log(`[janitor] trigger HIT on ${hits.length} target(s):`);
  for (const h of hits){
    console.log(` - ${h.name}: ${h.file} size ~ ${h.sizeGB.toFixed(2)} GB (min ${h.minGB} GB)`);
  }

  const rules = (CFG.purge && CFG.purge.rules) || [];
  const excludePrefixes = (CFG.purge && CFG.purge.excludePrefixes) || [];
  const maxDeletesPerRun = (CFG.purge && CFG.purge.limits && CFG.purge.limits.maxDeletesPerRun) || 50000;

  const lmdbPath = path.resolve(CWD, path.dirname(hits[0].file));

  const started = Date.now();
  const res = await purgeByRules({
    lmdbPath,
    rules,
    excludePrefixes,
    maxDeletesPerRun,
    dryRun: DRY_RUN,
    logger: console
  });
  const tookMs = Date.now() - started;
  console.log(`[janitor] purge summary: checked=${res.totalChecked} expired=${res.totalExpired} deleted=${res.totalDeleted} dryRun=${DRY_RUN} took=${tookMs}ms`);

  const reportFile = path.resolve(CWD, `RUNTIME/JANITOR/report-${new Date().toISOString().slice(0,10)}.json`);
  writeJsonSync(reportFile, {
    startedAt: new Date(started).toISOString(),
    finishedAt: nowIso(),
    dryRun: DRY_RUN,
    targetDir: lmdbPath,
    hits,
    summary: res
  });

  state.lastRunTs = Date.now();
  writeJsonSync(STATE_FILE, state);
}

async function loop(){
  const once = process.argv.includes('--once');
  if (once){
    await runOnce();
    return;
  }
  const intervalMinutes = Number(CFG.intervalMinutes) || 10;
  console.log(`[janitor] started | dryRun=${DRY_RUN} | interval=${intervalMinutes}m`);
  for(;;){
    try{
      await runOnce();
    }catch(e){
      console.error('[janitor] runOnce error:', e && e.stack || e);
    }
    await sleep(intervalMinutes * 60 * 1000);
  }
}

loop().catch(e=>{
  console.error('[janitor] fatal:', e && e.stack || e);
  process.exit(1);
});
