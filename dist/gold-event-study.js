import { GoldMacro as G } from './gold-macro-core.js';
import { GOLD_EVENT_RULES as R, goldEventArchiveRows, goldEventAssess, goldEventClassify, goldEventKlineUrl, goldEventPrices, goldEventValues, goldEventWindow } from './gold-event-study-core.js';
import { goldEventImpact, paintGoldEventImpact } from './gold-event-impact.js';

const $=id=>document.getElementById('macro-signal-'+id);
const pcts=(v,digits=2)=>Number.isFinite(v)?(v>0?'+':'')+v.toFixed(digits)+'%':'—';
const text=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
const side=v=>v===1?'偏多':v===-1?'偏空':'观望';
const fields={net:'新增非农就业',mom:'总体 CPI 环比（季调）','core-pce-mom':'核心 PCE 环比','fed-range':'联邦基金目标区间','high-yield':'得标收益率',cover:'投标倍数'};
function el(tag,value,cls){const n=document.createElement(tag);if(value!=null)n.textContent=value;if(cls)n.className=cls;return n;}
function format(key,v){
  if(Array.isArray(v)&&v.length===2&&v.every(Number.isFinite))return v.map(x=>x.toFixed(2)).join('–')+'%';
  if(!Number.isFinite(v))return '—';
  if(key==='net')return (v>0?'+':'')+v+' 千人';
  if(key==='cover')return v.toFixed(2)+' 倍';
  return v.toFixed(key==='high-yield'?3:1)+'%';
}
function external(url,label,market=false){
  let target=G.officialUrl(url);
  if(market){
    try{const u=new URL(url);target=u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
      (u.hostname==='fapi.binance.com'&&u.pathname==='/fapi/v1/klines'||u.hostname==='data.binance.vision'&&u.pathname.startsWith('/data/futures/um/daily/klines/XAUUSDT/5m/'))?u.href:null;}catch{target=null;}
  }
  if(!target)return null;
  const a=el('a',label);a.href=target;a.target='_blank';a.rel='noopener noreferrer';return a;
}
const metric=(title,value,note)=>{
  const d=el('div',null,'macro-signal-metric');d.append(el('dt',title),el('dd',value),el('small',note));return d;
};
const reason={
  schedule:'缺少精确到 5 分钟的官方事件时间。',
  'awaiting-data':'等待窗口内的官方公布值；当前不判断方向。',
  'missing-input':'缺少可比的公布值或上期值，不推断方向。',
  'awaiting-close':'等待公布后首个完整 15 分钟的 K 线收盘。',
  'quotes-missing':'尚未取得这一时段的完整币安 K 线，不使用现货或未收盘数据代替。',
  'no-data-direction':'较上期变动未达到阈值，或两项拍卖指标相互矛盾。',
  'not-confirmed':'首 15 分钟没有同向达到 0.10%，数据与价格未共同确认。',
  'late-data':'官方数据到达时已超过入场窗口。',
  expired:'已到第 20 分钟，不再生成盘中方向。',
  invalidated:'价格已回到公布前参考价或相反一侧，原方向失效。',
  'reference-only':'缺少窗口内可核验的数据快照，本次仅展示历史走势。',
  'too-few':'同类、同向且经价格确认的历史样本少于 5 次。',
  'weak-history':'历史净胜率或扣成本后的收益未达标。',
  supported:'数据、首 15 分钟走势和历史表现均达标。'
};

export function attachGoldEventStudy(clock,onImpactChange=()=>{}){
  const select=$('event'), badge=$('badge'), name=$('name'), why=$('reason'), stats=$('stats'), sources=$('sources');
  const historyNote=$('history-note'), historyRows=$('rows');
  let events=[], group='all', selected='', archive=[], archiveState='loading', generatedAt=null, records=[], fresh=false;
  let optionsStamp='', drawStamp='', revision=0, pending=0, impactRevision=-1, notifiedImpactRevision=-1;
  let impactPrices=new Map(), impactHistory=[];
  const quotes=new Map();
  const autoLabel='自动：跟随当前或下一项';
  const atOf=e=>Date.parse(e.at);
  const order=(a,b)=>a.at.localeCompare(b.at);
  const eligible=(e,now)=>{
    const w=goldEventWindow(e.at), obs=e.studyObservation;
    const t=Date.parse(obs?.syncedAt);
    return w&&obs?.at===e.at&&t>=w.at&&t<w.entry&&t<=now&&goldEventClassify(e.kind,goldEventValues(e.kind,obs)).side!==null?obs:null;
  };
  function rebuild(){
    const m=new Map(archive.filter(e=>group==='all'||G.topics[e.kind].group===group).map(e=>[e.id,e]));
    for(const e of events){
      const old=m.get(e.id);
      m.set(e.id,{...e,archived:old&&atOf(old)===atOf(e)?old:null});
    }
    records=[...m.values()].sort(order);
    if(selected&&!m.has(selected))selected='';
    revision++;
  }
  async function loadArchive(){
    if(archive.length)return;
    try{
      const response=await fetch('./data/gold-event-study.json',{cache:'no-store',signal:AbortSignal.timeout(7000)});
      if(!response.ok)throw new Error('history unavailable');
      const data=await response.json(), rows=goldEventArchiveRows(data);
      if(!rows.length||!G.isInstant(data.generatedAt))throw new Error('invalid history');
      archive=rows;generatedAt=data.generatedAt;archiveState='ready';rebuild();
    }catch{archiveState='unavailable';revision++;}
    tick();
  }
  const quoteKey=(e,complete)=>e.at+'|'+(complete?'exit':'confirm');
  function impactPrice(e){
    return e.archived?.price??e.price??quotes.get(quoteKey(e,true))?.price??quotes.get(quoteKey(e,false))?.price??null;
  }
  function impact(e,now=clock()){
    if(impactRevision!==revision){
      impactRevision=revision;
      impactHistory=records.flatMap(row=>{
        const price=impactPrice(row);
        return price?[{id:row.id,kind:row.kind,at:row.at,price}]:[];
      });
      impactPrices=new Map(impactHistory.map(row=>[row.id,row]));
    }
    const row=impactPrices.get(e.id);
    const result=goldEventImpact(e,{now,history:impactHistory,price:row&&atOf(row)===atOf(e)?row.price:null});
    return result.source==='thin'&&archiveState==='loading'?{...result,source:'loading',label:'读取历史波动…'}:result;
  }
  function ensureQuote(e,now,complete,retry=complete?90_000:11_000){
    const w=goldEventWindow(e.at), key=quoteKey(e,complete), q=quotes.get(key);
    if(!w||q?.price||q?.pending||q?.retryAt>now||pending>=4)return;
    const until=complete?w.exit:w.confirm;
    if(now<until)return;
    const url=goldEventKlineUrl(e.at,until);
    if(!url)return;
    pending++;quotes.set(key,{pending:true});
    void (async()=>{
      let price=null;
      try{
        const r=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(5500),redirect:'error'});
        if(r.ok){
          const bars=await r.json();
          if(Array.isArray(bars)&&bars.length<=17)price=goldEventPrices(bars,e.at,until);
        }
        if(complete&&!price?.complete)price=null;
      }catch{}
      quotes.set(key,{price,source:url,retryAt:clock()+retry});
      pending--;revision++;tick();
    })();
  }
  function snapshot(e,now){
    const archived=e.archived??(e.price?.complete?e:null);
    const obs=eligible(e,now);
    if(archived&&(!obs||archived.eligible))return archived;
    if(!e.result&&!obs)return archived;
    const q=quotes.get(quoteKey(e,true));
    if(!q?.price&&!archived)return null;
    const result=obs??e.result;
    return {...e,eligible:!!obs,values:goldEventValues(e.kind,result),price:q?.price??archived.price,
      priceSource:q?.source??archived.priceSource,dataSource:result?.source,timing:obs?'window-observed':e.timing};
  }
  function setOptions(current,auto,now){
    const future=records.filter(e=>atOf(e)>now).slice(0,8);
    const previous=records.filter(e=>atOf(e)<=now&&(e.result||e.archived||e.price||atOf(e)+20*60_000>now)).slice(-18).reverse();
    const offered=[...new Map([...future,...previous,auto,current].filter(Boolean).map(e=>[e.id,e])).values()];
    const stamp=offered.map(e=>e.id+'|'+e.at).join(';');
    if(optionsStamp!==stamp){
      optionsStamp=stamp;
      const opt=el('option',autoLabel);opt.value='';
      select.replaceChildren(opt,...offered.map(e=>{
        const o=el('option',G.formatBj(e.at,true)+' · '+G.topics[e.kind].name);o.value=e.id;return o;
      }));
    }
    if(select.value!==selected)select.value=selected;
  }
  function choose(id,focus=false){
    if(id&&!records.some(e=>e.id===id))return;
    selected=id;drawStamp='';tick();
    if(focus)select.focus();
  }
  function buildRows(h,matchedSide,now){
    const matches=new Set(h.matches.map(e=>e.id));
    if(!h.rows.length){historyRows.replaceChildren(el('p','当前没有已核验的同类价格窗口。','muted small'));return;}
    const table=el('table');table.setAttribute('aria-label','同类宏观事件的黄金永续历史走势');
    const heading=el('tr');
    for(const label of ['事件 · 北京时间','数据指向','首 15 分钟','随后 60 分钟涨跌','方向净收益']){
      const th=el('th',label);th.scope='col';heading.append(th);
    }
    const thead=el('thead');thead.append(heading);table.append(thead);
    const body=el('tbody');
    for(const e of h.rows.slice().reverse()){
      const matched=matches.has(e.id),tr=el('tr',null,matched?'match':null);
      const when=el('td');
      const replay=el('button',G.formatBj(e.at,true),'macro-signal-replay');replay.type='button';
      replay.addEventListener('click',()=>choose(e.id,true));when.append(replay);
      const firstMove=el('td',null,'macro-impact-table-cell'), value=el('span',pcts(e.price.first15Pct)), marker=el('span',null,'macro-impact-slot');
      firstMove.append(value,marker);paintGoldEventImpact(null,marker,goldEventImpact(e,{now,price:e.price}),{compact:true});
      tr.append(when,el('td',e.eligible?side(goldEventClassify(e.kind,e.values).side):'仅参考'),
        firstMove,el('td',pcts(e.price.holdPct)),
        el('td',matched?pcts(matchedSide*e.price.holdPct-R.roundTripCostPct):'—'));
      body.append(tr);
    }
    table.append(body);historyRows.replaceChildren(table);
  }
  function draw(e,w,now,history){
    if(!e){text(badge,'观望');badge.dataset.side='flat';text(name,'暂无可用事件');text(why,'等待日程或选择其他分类。');stats.replaceChildren();sources.hidden=true;historyRows.replaceChildren();text(historyNote,'');return;}
    const past=Boolean(w&&now>=w.entry), observed=fresh||past?eligible(e,now):null;
    const row=past?snapshot(e,now):null;
    const q=quotes.get(quoteKey(e,past&&now>=w.exit))??quotes.get(quoteKey(e,false));
    const values=row?.values??goldEventValues(e.kind,observed??(past?e.result:null));
    const price=row?.price??q?.price??quotes.get(quoteKey(e,false))?.price??null;
    const summary=goldEventAssess({event:{...e,eligible:row?.eligible===true||!!observed},values,price,archive:history,
      now,knownAt:Date.parse(observed?.syncedAt),retrospective:past});
    const historyReady=archiveState==='ready';
    const liveSide=!past&&historyReady?summary.side:0;
    text(badge,past?'历史复盘':side(liveSide));badge.dataset.side=past?'review':liveSide===1?'long':liveSide===-1?'short':'flat';
    text(name,G.topics[e.kind].name+' · '+G.formatBj(e.at,true)+(e.kind.startsWith('auction')?'（竞标截止）':''));
    let message=reason[summary.reason];
    if(summary.reason==='before-release')message=e.kind.startsWith('auction')?'尚未到竞标截止，随后等待财政部结果。':'尚未到公布时间，不提前判方向。';
    if(summary.reason==='supported'&&historyReady&&!past)message+=' 仅到 '+G.formatBj(w.entry).slice(-5)+'（北京时间）。';
    if(summary.reason==='supported'&&historyReady&&past)message='当时满足'+side(summary.side)+'条件；不是当前信号。';
    if(summary.reason==='supported'&&!historyReady)message='历史库尚未核验，暂不判方向。';
    if(past&&summary.reason!=='supported'){
      const hadSignalInputs=Boolean(row?.eligible||observed)&&Number.isFinite(price?.first15Pct)&&summary.macro.side!==null;
      message=(hadSignalInputs?'当时按规则观望。':'已过实时判断窗口。')+(message??'');
    }
    text(why,message??'观望，等待可核验的数据。');
    const h=summary.history, primary=values[0];
    const reaction=metric((e.kind.startsWith('auction')?'截止后':'公布后')+'首 15 分钟 · XAUUSDT',pcts(price?.first15Pct),
      price?(summary.macro.side?'数据指向'+side(summary.macro.side)+' · 同向确认阈值 0.10%':'收盘对比事件前一根 K 线'):'只读币安完整收盘 K 线');
    const reactionBadge=el('span',null,'macro-impact-slot');reaction.append(reactionBadge);
    paintGoldEventImpact(reaction,reactionBadge,impact(e,now),{compact:true});
    const cards=[metric('公布值 / 上期',primary?format(primary.key,primary.actual)+' / '+format(primary.key,primary.previous):'—',
      values.map(v=>fields[v.key]+(v.key==='cover'?' '+format(v.key,v.actual)+' / '+format(v.key,v.previous):'')).join(' · ')||'等待官方可比值'),
    reaction,
    metric('同类同向样本',historyReady?h.n+' / '+h.available+' 次':'—',historyReady?(summary.macro.side?'至少 5 次才进入判断':'数据方向未确认时只看原始历史'):'历史库'+(archiveState==='loading'?'加载中':'暂未连接')),
    metric('历史净胜率 / 中位数',h.n?Math.round(h.winRate*100)+'% / '+pcts(h.medianNet):'—',h.n?'成本压力测试 0.30%：'+pcts(h.stressMedian):'净胜率至少 70%，两个成本假设下的中位收益均须为正')];
    if(past&&price?.complete)cards.push(metric('本次复盘 · 随后 60 分钟',pcts(price.holdPct),'第 20 分钟开盘 → 第 80 分钟收盘，未扣成本'));
    stats.replaceChildren(...cards);
    sources.replaceChildren(...[external(row?.dataSource??observed?.source??e.result?.source,'官方数据'),
      external(e.calendar,'官方时间'),external(row?.priceSource??q?.source,'币安价格数据',true),
      observed?el('span','官方值记录于 '+G.formatBj(observed.syncedAt,true)+' 北京时间'):null].filter(Boolean));
    sources.hidden=!sources.childElementCount;
    text(historyNote,(e.kind.startsWith('auction')?'旧拍卖只有可核验的竞标截止时间，价格只作参考，不计入方向样本。 ':'回放只用本事件前已完成的价格窗口；绿色行表示同类、同向且价格已确认的样本。 ')+
      (generatedAt?'预载档案 '+archive.length+' 次 · 更新于 '+G.formatBj(generatedAt,true)+' 北京时间。':''));
    buildRows(h,summary.macro.side,now);
  }
  function tick(){
    const now=clock();
    const latest=records.filter(e=>{const w=goldEventWindow(e.at);return w&&w.at<=now&&now<w.exit+5*R.barMs;}).at(-1);
    const auto=latest??records.find(e=>atOf(e)>now)??records.at(-1)??null;
    const e=records.find(e=>e.id===selected)??auto;
    setOptions(e,auto,now);
    const w=goldEventWindow(e?.at);
    const peers=e?records.filter(row=>row.kind===e.kind&&row.id!==e.id&&goldEventWindow(row.at)?.exit<=now):[];
    if(w&&!e.archived&&!e.price){
      if(now>=w.exit)ensureQuote(e,now,true);
      else if(now>=w.confirm)ensureQuote(e,now,false);
    }
    for(const peer of peers.filter(x=>eligible(x,now)&&!x.price&&!x.archived).slice(-8).reverse())ensureQuote(peer,now,true);
    // Fill missing observed moves for recent calendar rows without fetching an entire new archive.
    if(archiveState!=='loading')for(const recent of records.filter(row=>row.result&&now-atOf(row)<=45*86_400_000&&
      (goldEventWindow(row.at)?.confirm??Infinity)<=now&&!impactPrice(row)).slice(-6).reverse()){
      if(quotes.get(quoteKey(recent,true))?.pending)continue;
      ensureQuote(recent,now,false,120_000);
    }
    if(notifiedImpactRevision!==revision){notifiedImpactRevision=revision;onImpactChange(now);}
    const phase=w?[w.at,w.confirm,w.entry,w.exit].filter(t=>now>=t).length:-1;
    const stamp=(e?.id??'')+'|'+phase+'|'+revision;
    if(drawStamp===stamp)return;
    drawStamp=stamp;
    draw(e,w,now,peers.map(p=>snapshot(p,now)).filter(Boolean));
  }
  select.addEventListener('change',()=>choose(select.value));
  function update(list,filter,online){
    events=list;fresh=online;if(group!==filter)selected='';group=filter;rebuild();tick();
  }
  void loadArchive();
  return {update,tick,choose,impact};
}
