import { goldEventWindow } from './gold-event-study-core.js';

const day=86_400_000;
const minimumSamples=5;
const levels=[['extreme','剧烈波动',.80],['high','高波动',.45],['medium','中波动',.20],['low','低波动',0]];
const rounded=v=>Number(v.toFixed(2))||0;
const levelFor=v=>levels.find(([, ,min])=>rounded(Math.abs(v))>=min);

// Impact is independent of the trade signal: it uses the size, not the direction, of the first 15-minute close-to-close move.
export function goldEventImpact(event,{now=Date.now(),price=null,history=[]}={}) {
  const w=goldEventWindow(event?.at);
  const auction=typeof event?.kind==='string'&&event.kind.startsWith('auction');
  const empty=(source,label,n=0)=>({tier:'unknown',source,label,auction,n,pct:null});
  const result=(source,pct,n)=>{
    const [tier,label]=levelFor(pct);
    return {tier,source,label,auction,n,pct:rounded(pct)};
  };
  if(!w||typeof event.kind!=='string'||!Number.isFinite(now))return empty('unavailable','暂无强度');
  if(now>=w.confirm&&Number.isFinite(price?.first15Pct))return result('measured',price.first15Pct,1);
  if(now>=w.at)return now<w.confirm?empty('forming','等待 15 分钟收盘'):empty('unavailable','暂无实测');

  // Previous-year same-kind windows only; do not mix auction cutoffs with macro release windows.
  const moves=new Map();
  for(const sample of history){
    const move=sample?.price?.first15Pct;
    if(sample?.kind!==event.kind||sample.id===event.id||!Number.isFinite(move))continue;
    const prior=goldEventWindow(sample.at);
    if(prior&&prior.confirm<=now&&prior.at>=now-365*day)moves.set(prior.at,Math.abs(move));
  }
  const values=[...moves.values()].sort((a,b)=>a-b), n=values.length;
  if(n<minimumSamples)return empty('thin','样本不足',n);
  return result('reference',(values[(n-1)>>1]+values[n>>1])/2,n);
}

export function paintGoldEventImpact(surface,slot,impact,{compact=false}={}) {
  const key=impact?[impact.tier,impact.source,impact.auction,impact.n,impact.pct,compact].join('|'):'';
  if(slot.dataset.impactKey===key)return;
  slot.dataset.impactKey=key;
  if(surface){
    if(impact)surface.dataset.impactTier=impact.tier;
    else delete surface.dataset.impactTier;
  }
  slot.hidden=!impact;
  slot.replaceChildren();
  if(!impact)return;
  const {tier,source,label,auction,n,pct}=impact;
  const signed=Number.isFinite(pct)?(source==='measured'&&pct>0?'+':'')+pct.toFixed(2)+'%':'';
  const badge=document.createElement('span');badge.className='macro-impact-badge';badge.dataset.impactTier=tier;
  const windowLabel=auction?'竞标截止后首 15 分钟':'公布后首 15 分钟';
  const bars=document.createElement('span');bars.className='macro-impact-bars';bars.setAttribute('aria-hidden','true');
  for(let i=0;i<4;i++)bars.append(document.createElement('i'));
  if(tier!=='unknown')badge.append(bars);
  const name=document.createElement('strong');name.textContent=label;badge.append(name);
  if(source==='measured'||source==='reference'){
    const fact=document.createElement('span');fact.className='macro-impact-fact';
    fact.textContent=source==='measured'?(auction?'截止后实测':'实测')+(compact?'':' '+signed):(auction?'截止后参考':'历史参考')+' '+signed;
    badge.append(fact);
  }
  if(source==='reference')badge.title=`最近一年同类的 ${n} 个窗口，${windowLabel}绝对涨跌的中位数，不预测方向。`;
  else if(source==='measured')badge.title=`${windowLabel}币安 XAUUSDT 永续已收盘涨跌 ${signed}，只反映该窗口变化。`;
  else if(source==='thin')badge.title=`已核验同类窗口 ${n} 次，至少 5 次才计算历史参考。`;
  slot.append(badge);
}
