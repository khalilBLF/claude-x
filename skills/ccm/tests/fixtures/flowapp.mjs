// Minimal app for browser tests: each page triggers one failure class.
import http from 'node:http';
const page = (body, script = '') => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>T</title><meta name="viewport" content="width=device-width"></head><body>${body}<script>${script}</script></body></html>`;
const routes = {
  '/': page('<h1>Home</h1><a href="/ok">OK page</a><button id="del" onclick="if(confirm(\'Delete all?\')){document.body.insertAdjacentHTML(\'beforeend\',\'<p>Deleted</p>\')}else{document.body.insertAdjacentHTML(\'beforeend\',\'<p>Kept</p>\')}">Delete</button>'),
  '/ok': page('<h1>All good</h1><label>Name <input name="n"></label><button onclick="fetch(\'/api/echo\',{method:\'POST\'}).then(r=>r.json()).then(j=>document.body.insertAdjacentHTML(\'beforeend\',\'<p>Saved \'+j.id+\'</p>\'))">Save</button>'),
  '/throws': page('<h1>Throws</h1><button onclick="setTimeout(()=>{throw new Error(\'boom from click\')})">Go</button>'),
  '/five': page('<h1>Five</h1><button onclick="fetch(\'/api/fail\').then(()=>document.body.insertAdjacentHTML(\'beforeend\',\'<p>Done</p>\'))">Load</button>'),
  '/console': page('<h1>Console</h1>', "console.error('ResizeObserver loop limit exceeded')"),
  '/width': page('<h1>Width</h1><p id=w></p>', "document.getElementById('w').textContent = 'W' + innerWidth"),
};
const srv = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/api/echo') { res.writeHead(201, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ id: 7, items: [1, 2] })); }
  if (u === '/api/fail') { res.writeHead(500); return res.end('internal'); }
  if (routes[u]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(routes[u]); }
  res.writeHead(404); res.end('nf');
});
srv.listen(Number(process.argv[2] || 0), '127.0.0.1', () => console.log(`ready http://127.0.0.1:${srv.address().port}`));
