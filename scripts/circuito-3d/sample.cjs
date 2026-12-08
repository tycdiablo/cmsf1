const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const b = await chromium.launch(); const p = await b.newPage();
 const d = fs.readFileSync(process.argv[2], 'utf8').trim();
 const pts = await p.evaluate((d) => { const el = document.createElementNS('http://www.w3.org/2000/svg', 'path'); el.setAttribute('d', d); const L = el.getTotalLength(); const o = []; for (let i = 0; i < 2000; i++) { const q = el.getPointAtLength(i / 2000 * L); o.push([q.x, q.y]); } return { L, o }; }, d);
 fs.writeFileSync(process.argv[3], JSON.stringify(pts)); await b.close(); })();
