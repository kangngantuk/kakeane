const { createCanvas } = require('canvas');
const WEB = require('../../CONFIG/WEB.js');
module.exports = (req, res) => {
  const size = 64; const c = createCanvas(size, size); const ctx = c.getContext('2d');
  const name = (WEB.SITE && WEB.SITE.name) || 'A';
  let hash = 0; for (let i=0;i<name.length;i++) hash = (hash*31 + name.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  ctx.fillStyle = `hsl(${hue} 70% 50%)`; ctx.fillRect(0,0,size,size);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 42px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle';
  ctx.fillText((name.trim()[0] || 'A').toUpperCase(), size/2, size/2 + 2);
  res.setHeader('Content-Type','image/png'); res.send(c.toBuffer('image/png'));
};
