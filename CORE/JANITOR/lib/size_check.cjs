'use strict';
const fs = require('fs');
const child = require('child_process');

function getFileSizeBytes(file){
  try{
    // Prefer DU (used blocks), fallback to stat size
    try{
      const out = child.execSync(`du -k ${JSON.stringify(file)}`, { stdio: ['ignore','pipe','ignore'] }).toString().trim();
      const kb = parseInt(out.split(/\s+/)[0], 10);
      if (!isNaN(kb)) return kb * 1024;
    }catch(_){ /* ignore */ }
    const st = fs.statSync(file);
    return st.size;
  }catch(_){ return -1; }
}

function getFileSizeGB(file){
  const bytes = getFileSizeBytes(file);
  return bytes < 0 ? -1 : (bytes / (1024*1024*1024));
}

module.exports = { getFileSizeBytes, getFileSizeGB };
