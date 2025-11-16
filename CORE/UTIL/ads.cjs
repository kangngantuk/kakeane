'use strict';
/**
 * CORE/UTIL/ads.cjs — HOT-RELOAD version
 * - Reads CONFIG/WEB.js fresh on every injectAds() call (no server restart needed)
 * - Sticky footer: full-width dark bar, NO-CROP (height auto), center, responsive
 * - In-content: insert before paragraph N, float left/right/center (mobile auto-center)
 */

const fs = require('fs');
const path = require('path');

/* ------------------ config loader (hot reload) ------------------ */
const WEB_PATH = path.join(__dirname, '../../CONFIG/WEB.js');
function loadWEB() {
  try { delete require.cache[require.resolve(WEB_PATH)]; } catch {}
  try { return require(WEB_PATH) || {}; } catch { return {}; }
}
function getADS() {
  const WEB = loadWEB();
  const fallback = {
    enabled: true,
    sticky: { enabled: true, htmlFile: 'CONFIG/ADS/ads-sticky.html' },
    content: { enabled: true, paragraphIndex: 2, float: 'left', htmlFile: 'CONFIG/ADS/ads-content.html' }
  };
  return (WEB && WEB.ADS) ? WEB.ADS : fallback;
}

/* ------------------ helpers ------------------ */
function readFileSafe(p){ try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }
function pickNthParagraphIndex(html, n){
  if(!html) return -1;
  const re=/<p\b[^>]*>/gi; let m,idx=-1,c=0;
  while((m=re.exec(html))){ c++; if(c===n){ idx=m.index; break; } }
  return idx;
}
function wrapContentAd(snippet, float){
  const pos=(String(float||'left').toLowerCase());
  const cls = pos==='center'?'ad-content ad-center':(pos==='right'?'ad-content ad-right':'ad-content ad-left');
  return `
<div class="${cls}" role="complementary" aria-label="advertisement">${snippet}</div>
`;}

/* ------------------ style + script (no-crop) ------------------ */
function buildGlobalStyleAndScript(){
  return (`<style id="ads-global-style">
/* in-content */
.ad-content{max-width:100%; margin:.5rem 0;}
.ad-content.ad-left{float:left; margin:.25rem .75rem .5rem 0;}
.ad-content.ad-right{float:right; margin:.25rem 0 .5rem .75rem;}
.ad-content.ad-center{display:flex; justify-content:center; clear:both;}
@media(max-width:767px){ .ad-content{float:none!important; display:flex; justify-content:center; margin:.5rem auto;} }
/* sticky bar */
.ads-sticky-box{position:fixed; left:0; right:0; bottom:0; z-index:2147483000; background:#0f1621; padding:8px 0; display:flex; justify-content:center; pointer-events:none; box-shadow:0 -8px 24px rgba(0,0,0,.24);}
.ads-sticky-inner{pointer-events:auto; width:728px; max-width:100%; /* height auto (set via JS) */ background:#0f1621; overflow:hidden;}
/* resizer */
.ad-resizer{position:relative; width:100%; height:auto; overflow:hidden; display:flex; align-items:center; justify-content:center;}
.ad-resizer > *{transform-origin:center center;}
</style>
<script id="ads-global-script">
(function(){
  function dims(el){
    var w = el.naturalWidth || parseInt(el.getAttribute('width')) || el.clientWidth || 0;
    var h = el.naturalHeight || parseInt(el.getAttribute('height')) || el.clientHeight || 0;
    try{
      var cs = window.getComputedStyle(el);
      if(!w) w = parseInt(cs.width)||w;
      if(!h) h = parseInt(cs.height)||h;
    }catch(e){}
    return {w:w, h:h};
  }
  // Fit width, never crop; cap scale at 1 to avoid blurry upscale
  function fitWidthNoCrop(ad, inner){
    if(!ad || !inner) return;
    var bw = inner.clientWidth;
    var d = dims(ad); if(!d.w || !d.h || !bw) return;
    var s = Math.min(bw / d.w, 1);
    var targetH = Math.round(d.h * s);
    ad.style.transformOrigin = 'center center';
    ad.style.transform = 'scale('+s+')';
    ad.style.width  = d.w + 'px';
    ad.style.height = d.h + 'px';
    ad.style.display = 'block';
    inner.style.height = targetH + 'px';
    var res = inner.querySelector('.ad-resizer'); if(res){ res.style.height = targetH + 'px'; }
  }
  function tryFit(root){
    var inner = root && root.querySelector('.ads-sticky-inner');
    var res = root && root.querySelector('.ad-resizer');
    if(!inner || !res) return;
    var ad = res.querySelector('iframe, img, object, embed, ins') || res.firstElementChild;
    if(ad) fitWidthNoCrop(ad, inner);
  }
  function observe(root){
    if(!('MutationObserver' in window)) return;
    var mo = new MutationObserver(function(){ tryFit(root); });
    mo.observe(root, {childList:true, subtree:true});
  }
  function init(){
    var root = document.querySelector('.ads-sticky-box');
    if(!root) return;
    tryFit(root); observe(root);
    window.addEventListener('resize', function(){ tryFit(root); });
  }
  if(document.readyState==='loading'){ document.addEventListener('DOMContentLoaded', init); } else { init(); }
})();
</script>`);
}

/* ------------------ main ------------------ */
function injectAds(ctx){
  try{
    const C = getADS(); // HOT-RELOAD here
    if(!C || !C.enabled) return ctx;
    ctx = ctx || {}; ctx.contentHtml = String(ctx.contentHtml || ''); ctx.ads = ctx.ads || {};

    // Global style/script
    ctx.ads.globalStyle = buildGlobalStyleAndScript();

    // ads-content
    try{
      const c = C.content || {};
      if(c.enabled){
        const p = path.join(process.cwd(), c.htmlFile || 'CONFIG/ADS/ads-content.html');
        const raw = readFileSafe(p).trim();
        if(raw){
          const n = Math.max(1, Number(c.paragraphIndex || 2));
          const pos = (c.float || 'left');
          const i = pickNthParagraphIndex(ctx.contentHtml, n);
          const w = wrapContentAd(raw, pos);
          ctx.contentHtml = i>=0 ? (ctx.contentHtml.slice(0,i)+w+ctx.contentHtml.slice(i)) : (ctx.contentHtml+w);
        }
      }
    }catch{}

    // ads-sticky
    try{
      const s = C.sticky || {};
      if(s.enabled){
        const p = path.join(process.cwd(), s.htmlFile || 'CONFIG/ADS/ads-sticky.html');
        const raw = readFileSafe(p).trim();
        if(raw){
          ctx.ads.stickyHtml = `
<div class="ads-sticky-box"><div class="ads-sticky-inner"><div class="ad-resizer">
${raw}
</div></div></div>`;
        }
      }
    }catch{}

    return ctx;
  }catch{ return ctx; }
}

module.exports = { injectAds };
