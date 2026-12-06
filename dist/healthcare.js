import { HEALTH_UNIVERSE,HEALTH_MARKETS,HEALTH_EVENT_TYPES,healthBreadth,relativeHealthDay } from './healthcare-core.js';

const $ = id => document.getElementById(id);
const node = (tag,text,cls) => {
  const el=document.createElement(tag);
  if(text!==undefined) el.textContent=text;
  if(cls) el.className=cls;
  return el;
};
const link = (text,href) => {
  const el=node('a',text); el.href=href; el.target='_blank'; el.rel='noopener noreferrer'; return el;
};
const sign = x => x>0?'positive':x<0?'negative':'';
const signed = (x,suffix='%') => Number.isFinite(x)?(x>0?'+':'')+x.toFixed(2)+suffix:'—';
const num = new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const cnTime = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const companies=HEALTH_UNIVERSE.filter(x=>!x.reference);
const lookup=new Map(companies.map(x=>[x.symbol,x]));
const marketButtons=[...document.querySelectorAll('[data-health-market]')];
let selected='all',shown=6,data=null,isBackup=false,loading=false;

function draw() {
  if(!data) return;
  const {quotes,events,missing,checkedAt}=data;
  const labels = healthBreadth(quotes,missing);
  const timestamp=Date.parse(checkedAt);
  $('health-state').textContent=(isBackup?'内置备份 · ':'最近检查 · ')+(Number.isFinite(timestamp)?cnTime.format(timestamp)+' 北京':'时间未记录');
  $('health-up').textContent=labels.available?labels.up+' / '+labels.available:'—';
  $('health-date').textContent=labels.day?labels.day+' 美股常规收盘 · '+labels.available+' / '+labels.total+' 家有效':'等待已收盘数据';
  $('health-ahead').textContent=labels.comparable?labels.ahead+' / '+labels.comparable:'—';
  const from=Date.now()-30*86_400_000;
  $('health-material').textContent=events.filter(e=>e.material&&Date.parse(e.date+'T23:59:59Z')>=from).length+' 条';
  const degraded=$('health-degraded'), messages=[];
  if(isBackup) messages.push('正在查看内置备份。在线站点更新后以带检查时点的在线快照为准。');
  if(missing.length) messages.push('本次未核实：'+missing.map(x=>lookup.get(x)?.code??x).join('、')+'。有旧价则保留，不重复触发异动。');
  if(!isBackup&&(!Number.isFinite(timestamp)||Date.now()-timestamp>38*3_600_000)) messages.push('最近检查时间较旧，暂不把这份快照当作最新。');
  degraded.hidden=!messages.length; degraded.textContent=messages.join(' ');
  $('health-benchmarks').replaceChildren(...['XLV','XBI'].map(symbol=>{
    const q=quotes[symbol], span=node('span');
    span.append(link(symbol,'https://finance.yahoo.com/quote/'+symbol+'/history/'),document.createTextNode(q?' '+q.session+' · '+signed(q.dayPct)+(missing.includes(symbol)?' · 旧值':''):' 未取得'));
    return span;
  }));
  const rows=companies.filter(x=>selected==='all'||x.market===selected).map(item=>{
    const {symbol,code,name,market,track,watch,ir,benchmark}=item;
    const q=quotes[symbol], old=missing.includes(symbol), rel=old||missing.includes(benchmark)?null:relativeHealthDay(item,quotes);
    const tr=node('tr'), company=node('th',undefined,'health-company'), close=node('td',q?num.format(q.close)+' '+q.currency:'—','health-quote');
    company.scope='row';
    company.append(link(code??symbol,'https://finance.yahoo.com/quote/'+encodeURIComponent(symbol)+'/history/'),node('small',name+' · '+HEALTH_MARKETS[market].label));
    close.append(node('small',q?q.session+(old?' · 旧值':''):'暂无收盘',old?'health-old':''));
    const relative=node('td',signed(rel,' pp'),sign(rel));
    if(benchmark) relative.append(node('small',benchmark));
    const check=node('td',watch,'health-check'), detail=node('small');
    detail.append(link('公司披露',ir)); check.append(detail);
    tr.append(company,node('td',track),close,node('td',signed(q?.dayPct),sign(q?.dayPct)),
      node('td',signed(q?.periodPct),sign(q?.periodPct)),relative,node('td',q?.volumeRatio!=null?q.volumeRatio.toFixed(2)+'×':'—'),check);
    return tr;
  });
  $('health-watch').replaceChildren(...rows);
  const priority=$('health-news-priority').value;
  const matches=events.filter(e=>(priority!=='material'||e.material)&&
    (selected==='all'||e.symbols.some(x=>lookup.get(x)?.market===selected)));
  const news=matches.slice(0,shown).map(e=>{
    const li=node('li',undefined,'health-event'), date=node('time',e.date), copy=node('div'), tags=node('div',undefined,'health-tags');
    date.dateTime=e.date;
    tags.append(node('span',e.symbols.map(x=>lookup.get(x)?.code??x).join(' / '),'pill imported'),
      node('span',HEALTH_EVENT_TYPES[e.type]??'公告','pill'));
    if(e.material) tags.append(node('span','重点','pill issue'));
    copy.append(tags,node('h3',e.title),node('p',e.summary,'muted'),node('p','下一项核验：'+e.next,'small'),link('查看原始公告',e.source));
    li.append(date,copy); return li;
  });
  $('health-events').replaceChildren(...(news.length?news:[node('li','此筛选暂无已收录公告。','muted')]));
  $('health-news-more').hidden=matches.length<=shown;
}

async function readSnapshot(path) {
  const response=await fetch(new URL(path,document.baseURI),{cache:'no-store',signal:AbortSignal.timeout(4500)});
  if(!response.ok) throw new Error('snapshot unavailable');
  const value=await response.json();
  if(value?.version!==1||!Array.isArray(value.events)||!Array.isArray(value.missing)||!value.quotes) throw new Error('bad snapshot');
  return value;
}
async function reload() {
  if(loading) return;
  loading=true;
  $('health-reload').disabled=true;
  try {
    const latest=await readSnapshot('./api/healthcare');
    data=latest; isBackup=latest.origin!=='online'; draw();
  } catch {
    if(data&&!isBackup) {
      $('health-state').textContent='在线更新失败 · 保留上次快照';
      return;
    }
    try { data=await readSnapshot('./data/healthcare.json'); isBackup=true; draw(); }
    catch { $('health-state').textContent='尚未取得可用快照'; }
  } finally { loading=false; $('health-reload').disabled=false; }
}
for(const el of marketButtons) el.addEventListener('click',()=>{
  selected=el.dataset.healthMarket; shown=6;
  for(const b of marketButtons) b.setAttribute('aria-pressed',String(b===el));
  draw();
});
$('health-news-priority').addEventListener('change',()=>{ shown=6; draw(); });
$('health-news-more').addEventListener('click',()=>{ shown+=6; draw(); });
$('health-reload').addEventListener('click',()=>{ void reload(); });
void reload();
