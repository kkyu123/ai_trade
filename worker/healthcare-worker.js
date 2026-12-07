// Bundled with the static assets and healthcare-core by build-site-worker.mjs.
const SNAPSHOT_KEY='watch/healthcare-v1.json';
const CONTRACT={version:1,timezone:'Asia/Shanghai',quoteSource:'Yahoo Finance 1d regular sessions',symbols:HEALTH_UNIVERSE,
  eventTypes:HEALTH_EVENT_TYPES,thresholds:HEALTH_THRESHOLDS,
  write:{method:'POST',path:'/api/healthcare',contentType:'application/json',jobHeader:'X-AI-Trade-Job: healthcare-watch',
    body:{events:[{date:'YYYY-MM-DD',symbols:['TEM'],type:'earnings',material:true,title:'公告标题',summary:'实证与限制',next:'下一项核验',source:'https://investors.tempus.com/具体公告'}],
      quotes:'可省略。覆盖缺失时可补充可信 Yahoo 已收盘日线计算结果：数组项 symbol, currency, session, close, dayPct, periodPct(可为 null), volumeRatio(可为 null)。'},
    instructions:'无新公告传 events:[]。先查 GET 当前快照，写后 GET 校验 checkedAt 与新增公告。只使用一手出处；同一公告不重发。休市保留原收盘。'} };

const commonHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(obj,status=200,head=false)=>new Response(head?null:JSON.stringify(obj),{status,
  headers:{...commonHeaders,'Content-Type':'application/json; charset=utf-8'}});
const goldMacroService=createGoldMacroService(GoldMacro);

async function refreshHealthQuote(symbol,now) {
  for(const host of ['query1.finance.yahoo.com','query2.finance.yahoo.com']) {
    try {
      const res=await fetch(healthQuoteUrl(symbol,host),{signal:AbortSignal.timeout(4500),redirect:'error',
        headers:{Accept:'application/json','User-Agent':'Mozilla/5.0'}});
      if(res.ok) return parseHealthChart(await res.json(),symbol,now);
    } catch { /* retry from the alternate hostname of the same source */ }
  }
  return null;
}

async function jsonBody(request,max=48_000) {
  if(+request.headers.get('content-length')>max) throw new Error('payload too large');
  if(!request.body) throw new Error('missing body');
  const reader=request.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,body='';
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>max) { await reader.cancel(); throw new Error('payload too large'); }
      body+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(body+decoder.decode());
  } finally { reader.releaseLock(); }
}

async function readHealthState(bucket) {
  const entry=await bucket.get(SNAPSHOT_KEY);
  if(!entry) return {entry:null,snapshot:HEALTH_SEED};
  const snapshot=await entry.json();
  if(snapshot?.version!==1||!snapshot.quotes||!Array.isArray(snapshot.events)||!Array.isArray(snapshot.missing)) throw new Error('bad stored snapshot');
  return {entry,snapshot};
}

async function writeHealthState(request,bucket) {
  // Requires the owner-only Sites dispatch boundary. The job header is an intent marker, not authentication.
  if(request.headers.get('x-ai-trade-job')!=='healthcare-watch'||request.headers.has('origin')||request.headers.has('sec-fetch-site')) return json({error:'service update only'},403);
  if(!/^application\/json(?:\s*;|$)/iu.test(request.headers.get('content-type')??'')) return json({error:'expected JSON'},415);
  const now=Date.now();
  let events,supplied;
  try {
    const body=await jsonBody(request);
    if(!Array.isArray(body?.events)||body.events.length>12||(body.quotes!==undefined&&(!Array.isArray(body.quotes)||body.quotes.length>HEALTH_UNIVERSE.length))) throw new Error('invalid update list');
    events=body.events.map(e=>healthEvent(e,now));
    supplied=new Map((body.quotes??[]).map(q=>{const v=checkHealthQuote(q,now);return [v.symbol,v];}));
  } catch(e) { return json({error:'invalid snapshot update',detail:e.message},400); }
  const {entry,snapshot:previous}=await readHealthState(bucket);
  const results=await Promise.all(HEALTH_UNIVERSE.map(async({symbol})=>{
    const q=supplied.get(symbol);
    if(q&&(!previous.quotes[symbol]||q.session>=previous.quotes[symbol].session)) return q;
    return refreshHealthQuote(symbol,now);
  }));
  const quotes=results.filter(Boolean), missing=HEALTH_UNIVERSE.filter((_,i)=>!results[i]).map(x=>x.symbol);
  const merged=mergeHealthSnapshot(previous,{quotes,events,missing},now);
  const result=await bucket.put(SNAPSHOT_KEY,JSON.stringify(merged.snapshot),{
    onlyIf:entry?{etagMatches:entry.etag}:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:'application/json'},
  });
  if(!result) return json({error:'concurrent update; reread the current snapshot before retrying'},409);
  return json({checkedAt:merged.snapshot.checkedAt,quoteCount:quotes.length,missing:merged.snapshot.missing,
    newEvents:merged.newEvents.length,materialEvents:merged.materialEvents,moves:merged.moves});
}

const assetType={html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',json:'application/json'};
export default {async fetch(request,env) {
  const {pathname}=new URL(request.url), get=request.method==='GET'||request.method==='HEAD', head=request.method==='HEAD';
  if(pathname==='/api/gold-macro') return goldMacroService.route(request,{bucket:env.BUCKET,seed:GOLD_MACRO_SEED});
  if(pathname==='/api/healthcare/contract'&&get) return json(CONTRACT,200,head);
  if(pathname==='/api/healthcare') {
    if(!env.BUCKET) return json({error:'snapshot storage not bound'},503,head);
    try {
      if(request.method==='POST') return await writeHealthState(request,env.BUCKET);
      if(!get) return json({error:'method not allowed'},405);
      const {entry,snapshot}=await readHealthState(env.BUCKET);
      return json({...snapshot,origin:entry?'online':'seed'},200,head);
    } catch { return json({error:'snapshot storage or upstream unavailable'},503,head); }
  }
  if(!get) return json({error:'method not allowed'},405);
  const key=pathname==='/'?'/index.html':pathname;
  if(!Object.hasOwn(SITE_ASSETS,key)) return json({error:'not found'},404,head);
  const mime=assetType[key.split('.').at(-1)];
  return new Response(head?null:SITE_ASSETS[key],{headers:{...commonHeaders,'Content-Type':mime+'; charset=utf-8'}});
}};
