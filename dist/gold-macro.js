import { GoldMacro as G } from './gold-macro-core.js';
import { attachGoldEventStudy } from './gold-event-study.js';
import { paintGoldEventImpact } from './gold-event-impact.js';

const $=id=>document.getElementById(id);
const nodes={
  title:$('macro-next-title'),when:$('macro-next-when'),impact:$('macro-next-impact'),link:$('macro-next-link'),
  hero:$('macro-next'),heroVolatility:$('macro-next-volatility'),
  clock:$('macro-clock'),label:$('macro-timer-label'),state:$('macro-state'),warning:$('macro-warning'),filters:$('macro-filters'),
  selection:$('macro-selection'),agenda:$('macro-agenda'),count:$('macro-agenda-count'),bls:$('macro-bls-note'),results:$('macro-results'),reload:$('macro-reload')
};
const minute=60_000, day=1_440*minute;
const counts=[...nodes.clock.querySelectorAll('[data-count]')];
const state={data:null,filter:'all',next:null,loading:false,poll:null,offset:0,fallback:false,expanded:null};
const safeNow=()=>Date.now()+state.offset;
let impactTargets=[];
const study=attachGoldEventStudy(safeNow,paintImpacts);
function node(tag,cls,text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!==undefined&&text!==null)el.textContent=text;
  return el;
}
function paintImpacts(now){
  for(const {surface,slot,event} of impactTargets)paintGoldEventImpact(surface,slot,event?study.impact(event,now):null);
}
function impactSlot(surface,event){
  const slot=node('span','macro-impact-slot');slot.hidden=true;
  impactTargets.push({surface,slot,event});return slot;
}
function link(url,display){
  const target=G.officialUrl(url);
  if(!target)return null;
  const el=node('a',null,display);
  el.href=target;el.target='_blank';el.rel='noopener noreferrer';
  return el;
}
function validEvent(e){return G.topics[e?.kind]&&G.isInstant(e.at)&&typeof e.id==='string'&&typeof e.period==='string';}
function dataOk(v){return v?.version===1&&Array.isArray(v.events)&&v.events.length<=300&&v.events.every(validEvent);}
function category(e){return node('span','macro-category',G.topics[e.kind].badge);}
function displayPeriod(e){
  if(e.kind==='fomc')return e.period+' 决议';
  if(e.kind.startsWith('auction'))return '美东 '+e.period;
  return e.period+' 数据';
}
function precision(n,d=1){return Number.isFinite(n)?n.toLocaleString('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';}
function formatValue(m,v){
  if(v===null||v===undefined)return '—';
  const places=m.places??(m.unit==='thousand'?0:1);
  if(m.unit==='range')return Array.isArray(v)&&v.length===2?v.map(x=>precision(x,2)).join('–')+'%':'—';
  if(!Number.isFinite(v))return '—';
  if(m.unit==='percent'||m.unit==='auction-yield')return precision(v,places)+'%';
  if(m.unit==='ratio')return precision(v,places)+' 倍';
  if(m.unit==='thousand')return (v>0?'+':'')+precision(v,0)+' 千';
  return precision(v,places);
}
function formatChange(c){
  if(!c)return '—';
  const d=c.unit==='pp'||c.unit==='bp'&&!Number.isInteger(c.value)?1:c.unit==='ratio'?2:0;
  const units={pp:' 个百分点',bp:' bp',ratio:' 倍',thousand:' 千'};
  return (c.value>0?'+':'')+precision(c.value,d)+(units[c.unit]??'');
}
function addCell(dl,label,value,note,source){
  const cell=node('div','macro-cell');
  cell.append(node('dt',null,label),node('dd',null,value));
  if(note){const small=node('small');small.append(link(source,note)??document.createTextNode(note));cell.append(small);}
  dl.append(cell);
}
function renderMetric(row){
  const item=node('section','macro-metric');
  item.append(node('h3','macro-metric-label',row.label));
  const dl=node('dl','macro-cells');
  const p=row.previous,y=row.yearAgo,yDelta=G.compare(row,y),pDelta=G.compare(row,p);
  addCell(dl,'公布值',formatValue(row,row.actual),row.actual===null?'官方口径暂无可比值':null);
  addCell(dl,'上期',formatValue(row,p?.value),p?(p.period+(pDelta?' · 较上期 '+formatChange(pDelta):'')):null,p?.source);
  addCell(dl,'上年可比期',formatValue(row,y?.value),y?.period,y?.source);
  addCell(dl,'与上年差',formatChange(yDelta),yDelta?.basis??null);
  item.append(dl);
  return item;
}
function renderAgenda(e,now){
  const place=node('li','macro-event');
  const time=node('time','macro-event-clock');time.dateTime=e.at;
  const [date,clock]=G.formatBj(e.at).split(' ');
  time.append(node('span',null,date),node('strong',null,clock));
  const info=node('div','macro-event-info');
  info.append(node('p','macro-event-name',G.topics[e.kind].name));
  const m=node('div','macro-event-meta');
  m.append(category(e),node('span',null,displayPeriod(e)));
  if(G.eventStatus(e,now)==='awaiting')m.append(node('span','macro-event-wait','等待官源'));
  else if(e.timing==='bid-close')m.append(node('span',null,'竞标截止'));
  else if(e.timing==='usual')m.append(node('span',null,'常规时刻'));
  const a=link(e.calendar,'官方日程');
  if(a)m.append(a);
  info.append(m,impactSlot(place,e));place.append(time,info);
  return place;
}
function renderRelease(e,index){
  const box=node('details','macro-result');
  box.dataset.event=e.id;
  box.open=state.expanded===null?index===0:state.expanded===e.id;
  const summary=node('summary'), line=node('div','macro-release-meta');
  line.append(category(e),node('span',null,G.formatBj(e.at,true)+' 北京时间'),node('span',null,displayPeriod(e)));
  const b=node('div','macro-result-main'), title=node('div','macro-impact-heading');
  title.append(node('span','macro-result-title',G.topics[e.kind].name),impactSlot(box,e));
  b.append(title,line);
  summary.append(b);box.append(summary);
  const panel=node('div','macro-result-body'), data=node('div','macro-metrics');
  for(const row of e.result.measures??[])data.append(renderMetric(row));
  panel.append(data);
  const sources=node('div','macro-release-meta');
  const a=link(e.result.source,'核对官方数据'), c=link(e.calendar,'核对发布时间');
  if(a)sources.append(a);
  if(c)sources.append(c);
  const replay=node('button','macro-signal-replay','查看黄金方向复盘');replay.type='button';
  replay.addEventListener('click',()=>study.choose(e.id,true));sources.append(replay);
  sources.append(node('span',null,'采集 '+G.formatBj(e.result.syncedAt,true)+' 北京时间'));
  panel.append(sources);box.append(panel);
  summary.addEventListener('click',()=>{state.expanded=box.open?'':e.id;});
  return box;
}
function render(){
  if(!state.data)return;
  const now=safeNow(),view=state.data.events.filter(e=>state.filter==='all'||G.topics[e.kind].group===state.filter);
  const next=view.find(e=>G.eventStatus(e,now)==='scheduled')??null;
  state.next=next;
  const pending=view.filter(e=>G.eventStatus(e,now)==='awaiting'&&now-Date.parse(e.at)<4*day).slice(-3).reverse();
  const upcoming=view.filter(e=>G.eventStatus(e,now)==='scheduled'&&Date.parse(e.at)<=now+90*day);
  const published=view.filter(e=>G.eventStatus(e,now)==='published').reverse().slice(0,8);
  const snap=state.data;
  nodes.state.textContent=(snap.checkedAt?(state.fallback||snap.origin==='seed'?'快照采集 ':'最近检查 ')+G.formatBj(snap.checkedAt,true):'尚无检查记录')+' · 北京时间';
  const notes=[];
  if(state.fallback||snap.degraded)notes.push('同步暂未返回，以下保留最近已核验快照；请先核对时间。');
  if(pending.length)notes.push('已到发布时间但尚未取到当期官方值的事件显示「等待官源」。');
  nodes.warning.hidden=!notes.length;
  nodes.warning.textContent=notes.join(' ');
  nodes.title.textContent=next?G.topics[next.kind].name:'暂无已确认的下一项';
  nodes.when.textContent=next?G.formatBj(next.at,true)+' 北京时间 · '+G.formatEt(next.at)+(next.timing==='usual'?'（常规时刻）':''):'新日程发布后会自动补上。';
  nodes.impact.textContent=next?G.topics[next.kind].impact:'可查看已经公布的数据或切换筛选。';
  nodes.label.textContent=next?.timing==='bid-close'?'距离竞标截止':'距离公布';
  const url=G.officialUrl(next?.calendar);
  nodes.link.hidden=!url;
  if(url)nodes.link.href=url;
  nodes.selection.textContent=(G.filters.find(f=>f[0]===state.filter)?.[1]??'全部事件')+' · '+published.length+' 项历史发布';
  nodes.count.textContent='未来 90 天 · '+upcoming.length+' 项';
  const fallbackBls=snap.calendarHealth?.bls?.ok===false&&(state.filter==='all'||state.filter==='jobs'||state.filter==='inflation');
  nodes.bls.hidden=!fallbackBls;
  nodes.bls.textContent='BLS 日程沿用已核验清单；临时改期以官方日程链接为准。';
  const rows=[...pending,...upcoming];
  impactTargets=[{surface:nodes.hero,slot:nodes.heroVolatility,event:next}];
  nodes.agenda.replaceChildren(...(rows.length?rows.map(e=>renderAgenda(e,now)):[node('li','muted','这个类别暂无已确认日程。')]));
  nodes.results.replaceChildren(...(published.length?published.map(renderRelease):[node('p','muted','暂无已同步的当期官方值。')]));
  study.update(view,state.filter,!state.fallback&&!snap.degraded&&snap.origin==='live');
  tick(false);
}
function tick(onExpiry=true){
  const parts=state.next?G.countdown(state.next.at,safeNow()):null;
  if(!parts&&state.next&&onExpiry){render();void refresh();return;}
  counts.forEach((el,i)=>{const value=parts?String(parts[i]).padStart(2,'0'):'—';if(el.textContent!==value)el.textContent=value;});
  study.tick();
}
function scheduleNext(){
  clearTimeout(state.poll);
  if(document.hidden)return;
  const now=safeNow();
  const eventDistance=state.next?Date.parse(state.next.at)-now:Infinity;
  const dueRecent=state.data?.events.some(e=>G.eventStatus(e,now)==='awaiting'&&now-Date.parse(e.at)<30*minute);
  const dueStudy=state.data?.events.some(e=>!e.studyObservation&&Date.parse(e.at)<=now&&now-Date.parse(e.at)<20*minute);
  const delay=dueRecent||dueStudy||eventDistance<2*minute?25_000:Math.min(5*minute, Math.max(25_000,eventDistance+1000));
  state.poll=setTimeout(()=>void refresh(),delay);
}
async function get(url,timeout){
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(timeout)});
  if(!response.ok)throw new Error('not ready');
  const data=await response.json();
  if(!dataOk(data))throw new Error('invalid calendar response');
  return {data,serverDate:response.headers.get('date')};
}
async function refresh(){
  if(state.loading)return;
  state.loading=true;nodes.reload.disabled=true;
  try{
    const result=await get('./api/gold-macro',18_000);
    const server=Date.parse(result.serverDate);
    if(Number.isFinite(server))state.offset=server-Date.now();
    state.data=result.data;
    state.fallback=false;
  }catch{
    state.fallback=true;
    if(!state.data)try{state.data=(await get('./data/gold-macro.json',5_000)).data;}catch{}
  }finally{
    state.loading=false;nodes.reload.disabled=false;
    if(state.data)render();else{nodes.warning.textContent='日程数据暂未连接，请稍后重试。';nodes.warning.hidden=false;nodes.state.textContent='等待数据源';}
    scheduleNext();
  }
}
for(const [id,label] of G.filters){
  const b=node('button','macro-filter',label);
  b.type='button';b.setAttribute('aria-pressed',String(id==='all'));b.dataset.filter=id;
  b.addEventListener('click',()=>{state.filter=id;state.expanded=null;for(const k of nodes.filters.children)k.setAttribute('aria-pressed',String(k===b));render();scheduleNext();});
  nodes.filters.append(b);
}
nodes.reload.addEventListener('click',()=>void refresh());
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(state.poll);else{tick(false);void refresh();}});
setInterval(()=>{if(!document.hidden)tick();},1000);
void refresh();
