import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../dist/',import.meta.url)));
const port = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT should be 1–65535.');
const mime = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.json':'application/json; charset=utf-8',
};
const server = createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  if (req.method!=='GET' && req.method!=='HEAD') {
    res.writeHead(405,{Allow:'GET, HEAD'}).end(); return;
  }
  try {
    const raw = decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
    if (raw.includes('\\') || raw.includes('\0')) throw new Error('bad path');
    const path = resolve(root,'.'+(raw==='/'?'/index.html':raw));
    if (!path.startsWith(root+sep) || !mime[extname(path)]) throw new Error('asset not found');
    const st = await stat(path);
    if (!st.isFile()) throw new Error('file not found');
    res.writeHead(200,{'Content-Type':mime[extname(path)],'Content-Length':st.size});
    if (req.method==='HEAD') res.end();
    else {
      const stream=createReadStream(path);
      stream.on('error',()=>res.destroy()); stream.pipe(res);
    }
  } catch {
    res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'}).end('Not found');
  }
});
server.listen(port,'127.0.0.1',()=>console.log('Local: http://127.0.0.1:'+port+'/'));
