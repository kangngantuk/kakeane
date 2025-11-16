'use strict';
const fs = require('fs');
const path = require('path');

function nowIso(){ return new Date().toISOString(); }
function sleep(ms){ return new Promise(r=>setTimeout(r, ms)); }

function ensureDirSync(p){
  const dir = path.dirname(p);
  fs.mkdirSync(dir, { recursive: true });
}

function writeJsonSync(file, data){
  ensureDirSync(file);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function readJsonSafe(file, fallback){
  try{ return JSON.parse(fs.readFileSync(file,'utf8')); }catch(_){ return fallback; }
}

module.exports = { nowIso, sleep, ensureDirSync, writeJsonSync, readJsonSafe };
