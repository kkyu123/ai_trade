import { importMarket, localBounds, MAX_BYTES, measureRisk, replay } from './engine.js';
import { DEMOS } from './demo.js';
import { amount, dayText, paintEquity, paintPrices, percent, price, timeText } from './chart.js';

const $ = id => document.getElementById(id);
const txt = (id, value) => { $(id).textContent=value; };
const formatIso = t => t===null ? '' : new Date(t).toISOString();
const labels = { plain:'突破基线', weekly:'突破＋周线过滤', hold:'同期持有', cash:'同期空仓' };
const dom = (tag,className,text) => {
  const node=document.createElement(tag);
  if(className) node.className=className;
  if(text!==undefined) node.textContent=text;
  return node;
};
function putNotice(id,text,status) {
  const e=$(id); e.textContent=text;
  e.classList.toggle('error',status==='error'); e.classList.toggle('warn',status==='warn');
}
function color(e,val) {
  e.classList.toggle('positive',val>1e-8);
  e.classList.toggle('negative',val < -1e-8);
}
function tr(items) {
  const row=dom('tr');
  for(const item of items) row.append(typeof item==='string' ? dom('td','',item) : item);
  return row;
}
function signTd(text,val) { const cell=dom('td','',text); color(cell,val); return cell; }
const formField = (form, name) => form.elements.namedItem(name);
const csv = rows => rows.map(row=>row.map(v=>{
  const t=String(v??'');
  return /[",\r\n]/u.test(t) ? '"'+t.replaceAll('"','""')+'"' : t;
}).join(',')).join('\r\n')+'\r\n';
function downloadCsv(name, rows) {
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv(rows)],{type:'text/csv;charset=utf-8'}));
  const a=dom('a'); a.href=url; a.download=name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),15_000);
}

let datasets=DEMOS;
let selected=DEMOS[0];
let range=90;
let view='market';
let result=null;
let replayTouched=false;
let firstRisk=true;
const replayForm=$('replay-form');
const riskForm=$('risk-form');

function updateDatasetSelect() {
  $('dataset').replaceChildren(...datasets.map(d=>{
    const parts=d.detail.split(':');
    const venue=parts.length>=4 ? parts.slice(1,3).join(' / ') : d.detail!==d.label?d.detail:'导入';
    const opt=dom('option','',d.label+(d.kind==='demo'?' · 合成样本':' · '+venue+' · '+d.interval));
    opt.value=d.id; opt.selected=d.id===selected.id;
    opt.title=d.detail;
    return opt;
  }));
}

function windowBars() { return range==='all' ? selected.bars : selected.bars.slice(-range); }
function drawMarket() {
  const bars=windowBars(), first=bars[0], last=bars.at(-1);
  const delta=100*(last.close/first.close-1);
  let hi=-Infinity, lo=Infinity;
  for(const b of bars) { hi=Math.max(hi,b.high); lo=Math.min(lo,b.low); }
  txt('latest',price(last.close)); txt('latest-time',timeText(last.time)+' 开盘时刻 · 北京');
  txt('change',percent(delta)); color($('change'),delta);
  txt('extremes',price(hi)+' / '+price(lo)); txt('bar-count','图表范围内 '+bars.length+' 根');
  txt('data-kind',selected.kind==='demo'?'合成样本':'导入 · 非实时');
  $('data-kind').classList.toggle('imported',selected.kind!=='demo');
  txt('data-label',selected.label); txt('source',selected.source);
  txt('coverage',dayText(selected.bars[0].time)+' 至 '+dayText(last.time));
  txt('interval',selected.interval+' · '+selected.bars.length+' 根');
  txt('group-name',selected.detail);
  const kind=paintPrices($('price-chart'),bars,$('cursor'));
  txt('chart-meta',kind+' · 报价单位随数据源 · 北京时间');
  $('recent').replaceChildren(...selected.bars.slice(-6).reverse().map(b=>tr([
    timeText(b.time),price(b.open),price(b.high),price(b.low),price(b.close),b.volume===null?'—':amount(b.volume),
  ])));
}

function resetReplayDates() {
  const bars=selected.bars;
  const first=dayText(bars[0].time), last=dayText(bars.at(-1).time);
  const use=dayText(bars[Math.max(0,bars.length-245)].time);
  for(const key of ['from','to']) {
    const el=formField(replayForm,key);
    el.min=first; el.max=last; el.value=key==='from'?use:last;
  }
  formField(replayForm,'week').disabled=selected.interval!=='1d';
  formField(replayForm,'dropLast').checked=selected.kind==='imported';
}
function clearReplay(message) {
  result=null;
  $('replay-output').hidden=true; $('replay-trades').hidden=true;
  putNotice('replay-status',message,'warn');
}
function setDataset(d) {
  selected=d;
  resetReplayDates();
  clearReplay('当前数据集已更换；请用新数据运行回放。');
  if(view==='market') drawMarket();
}

function renderTradeTable() {
  const chosen=result?.variants.find(v=>v.mode===$('trade-mode').value);
  const entries=chosen?.trades??[];
  const t=$('trade-table');
  $('export-trades').disabled=entries.length===0;
  txt('trade-count',entries.length ? '共 '+entries.length+' 笔，表格显示最近 '+Math.min(25,entries.length)+' 笔，可导出全部。' : '此版本未产生已结算成交。');
  t.replaceChildren(...entries.slice(-25).reverse().map(x=>tr([
    timeText(x.entryTime)+' / '+price(x.entryRef),timeText(x.exitTime)+' / '+price(x.exitRef),
    price(x.size),signTd(amount(x.net),x.net),x.reason,
  ])));
  if (!entries.length) {
    const cell=dom('td','muted','未成交属于回放结果，不补记成交。'); cell.colSpan=5;
    const row=dom('tr');row.append(cell);t.append(row);
  }
}
function renderReplay() {
  $('replay-output').hidden=false; $('replay-trades').hidden=false;
  txt('tested-window',selected.label+' · '+(selected.kind==='demo'?'合成样本':'本地导入')+' · '+dayText(result.first)+' 至 '+dayText(result.last)+'（北京）');
  $('equity-legend').replaceChildren(...result.variants.map(v=>dom('span','legend-dot '+v.mode,labels[v.mode])));
  paintEquity($('equity-chart'),result.variants);
  $('comparison').replaceChildren(...result.variants.map(v=>tr([
    labels[v.mode],signTd(percent(v.returnPct),v.returnPct),v.drawdownPct.toFixed(2)+'%',
    String(v.trades.length),v.exposure+' / '+v.windowBars,amount(v.costs),
  ])));
  $('trade-mode').replaceChildren(...result.variants.map(v=>{
    const opt=dom('option','',labels[v.mode]);opt.value=v.mode;return opt;
  }));
  renderTradeTable();
}
function calculateReplay() {
  replayTouched=true;
  try {
    const f=formField;
    const {start,end}=localBounds(f(replayForm,'from').value,f(replayForm,'to').value);
    const config=Object.fromEntries(['entry','exit','week','bp','starting'].map(k=>[k,f(replayForm,k).valueAsNumber]));
    result=replay(selected.bars,{...config,start,end,daily:selected.interval==='1d',
      delay:Number(f(replayForm,'delay').value),dropLast:f(replayForm,'dropLast').checked});
    renderReplay();
    const info=result.daily
      ? (result.weeklyReady ? '回放完成。比较时同时看暴露根数、回撤与摩擦。' : '回放完成。周线版略去：窗口前及窗口内的完整 UTC 周线预热不足。')
      : '回放完成。当前不是日线数据，只比较突破基线、持有与空仓。';
    putNotice('replay-status',info,result.weeklyReady?'':'warn');
  } catch (e) {
    clearReplay('');
    putNotice('replay-status',e.message,'error');
  }
}
function calculateRisk() {
  try {
    const inputs=Object.fromEntries(new FormData(riskForm));
    const r=measureRisk(inputs);
    $('risk-output').hidden=false;
    txt('qty',price(r.quantity));
    txt('notional','名义价值 '+amount(r.notional)+' / 上限 '+amount(r.maxNotional));
    txt('loss',amount(r.stopLoss)+' / 预算 '+amount(r.maxRisk));
    txt('reward',amount(r.reward));color($('reward'),r.reward);
    txt('rr',r.rr===null?'—':r.rr.toFixed(2)+' R');
    txt('break-even',price(r.breakEven));
    txt('stress',amount(r.stressLoss)+'（假设平仓 '+price(r.stressPrice)+'）');
    txt('risk-detail',r.quantity===0 ? '当前预算或名义上限容纳不了一个数量步长。'
      : (r.capBinds?'数量受名义价值上限约束。':'数量受计划风险约束。')+
        (r.stressLoss>r.maxRisk+1e-8?' 跳空情景已超过风险预算。':' 该情景亏损在所填预算内。')+
        (r.reward<=0?' 到目标价的收益仍未覆盖成本。':''));
    putNotice('risk-status','');
  } catch(e) {
    $('risk-output').hidden=true;
    putNotice('risk-status',e.message,'error');
  }
}

function showView(route=location.hash.slice(1)) {
  view=['market','replay','risk'].includes(route)?route:'market';
  for(const id of ['market','replay','risk']) $(id).hidden=id!==view;
  for(const a of document.querySelectorAll('[data-view]')) {
    if(a.dataset.view===view) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  if(view==='market') drawMarket();
  if(view==='replay') {
    if (!replayTouched && selected.kind==='demo') calculateReplay();
    else if (result) paintEquity($('equity-chart'),result.variants);
  }
  if(view==='risk' && firstRisk) { firstRisk=false; calculateRisk(); }
}

$('import').addEventListener('click',()=>$('file').click());
$('file').addEventListener('change',async()=>{
  const file=$('file').files[0]; $('file').value='';
  if(!file) return;
  if(file.size>MAX_BYTES) { putNotice('file-status','这个文件超过 8 MiB。可按标的或日期拆分。','error'); return; }
  $('import').disabled=true;
  try {
    let raw;
    try { raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); }
    catch { throw new Error('请选择 UTF-8 编码的 CSV、TSV 或 JSON 文件。'); }
    const imports=importMarket(raw,file.name);
    datasets=[...DEMOS,...imports];setDataset(imports[0]);updateDatasetSelect();
    putNotice('file-status','已在此标签页读取 '+imports.length+' 组本地数据；未上传。刷新后可重新导入。');
  } catch(e) { putNotice('file-status',e.message,'error'); }
  finally { $('import').disabled=false; }
});
$('dataset').addEventListener('change',()=>{
  const d=datasets.find(d=>d.id===$('dataset').value);
  if(!d) return;
  setDataset(d);
  putNotice('file-status',d.kind==='demo'
    ? '内置合成样本不是实时价格。支持 CSV、TSV、JSON；文件不上传。'
    : '当前为本地导入行情，并非实时；区分标的、场所和合约类型。');
});
for(const b of document.querySelectorAll('[data-range]')) {
  b.addEventListener('click',()=>{
    range=b.dataset.range==='all'?'all':Number(b.dataset.range);
    for(const k of document.querySelectorAll('[data-range]')) k.setAttribute('aria-pressed',String(k===b));
    drawMarket();
  });
}
$('export-data').addEventListener('click',()=>downloadCsv('ai-trade-ohlc.csv',[
  ['time','open','high','low','close','volume'],...selected.bars.map(v=>[formatIso(v.time),v.open,v.high,v.low,v.close,v.volume]),
]));
replayForm.addEventListener('submit',e=>{e.preventDefault();calculateReplay();});
replayForm.addEventListener('input',()=>{replayTouched=true;clearReplay('参数已改。请重新运行，避免误读旧结果。');});
$('trade-mode').addEventListener('change',renderTradeTable);
$('export-trades').addEventListener('click',()=>{
  const chosen=result?.variants.find(v=>v.mode===$('trade-mode').value);
  if(!chosen) return;
  downloadCsv('ai-trade-replay-'+chosen.mode+'.csv',[
    ['entry_bar_utc','entry_reference','entry_signal_bar_utc','exit_bar_utc','exit_reference','exit_signal_bar_utc','size','entry_cost','exit_cost','net','reason'],
    ...chosen.trades.map(x=>[formatIso(x.entryTime),x.entryRef,formatIso(x.entrySignalTime),formatIso(x.exitTime),
      x.exitRef,formatIso(x.exitSignalTime),x.size,x.openCost,x.closeCost,x.net,x.reason]),
  ]);
});
riskForm.addEventListener('submit',e=>{e.preventDefault();calculateRisk();});
riskForm.addEventListener('input',()=>{$('risk-output').hidden=true;putNotice('risk-status','参数已改，点击「计算场景」刷新结果。','warn');});
$('reset-risk').addEventListener('click',()=>{riskForm.reset();calculateRisk();});
window.addEventListener('hashchange',()=>showView());
for(const a of document.querySelectorAll('a[href^="#"]')) {
  a.addEventListener('click',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.button!==0) return;
    e.preventDefault();
    if(a.hash==='#content') { $('content').tabIndex=-1; $('content').focus(); return; }
    if(a.hash!==location.hash) history.pushState(null,'',a.hash);
    showView(a.hash.slice(1)); window.scrollTo(0,0);
  });
}
window.addEventListener('popstate',()=>{showView();});
let resize;
window.addEventListener('resize',()=>{
  cancelAnimationFrame(resize);
  resize=requestAnimationFrame(()=>{
    if(view==='market') drawMarket();
    else if(view==='replay' && result) paintEquity($('equity-chart'),result.variants);
  });
});
updateDatasetSelect();
resetReplayDates();
showView();
