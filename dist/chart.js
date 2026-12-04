const NS = 'http://www.w3.org/2000/svg';
const colors = ['#59dfc2','#c2a0fa','#e7b967','#8c9aaf'];
const palette = { up:'#5bdcba', down:'#f47f91', grid:'#263247', text:'#a4b2c6' };
export const price = n => new Intl.NumberFormat('zh-CN',{maximumSignificantDigits:10}).format(n);
export const amount = n => new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n);
export const percent = n => (n>1e-8?'+':'') + (Math.abs(n)<1e-8?0:n).toFixed(2) + '%';
const dateOnly = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const dateLabel = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit'});
const shortClock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const withTime = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const dayText = t => dateOnly.format(t);
export const timeText = t => withTime.format(t);
function S(tag, attributes = {}, text = null) {
  const e = document.createElementNS(NS,tag);
  for (const [key,value] of Object.entries(attributes)) e.setAttribute(key, value);
  if(text !== null) e.textContent = text;
  return e;
}
function pathData(a) {
  return a.map(([x,y],i)=>(i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)).join(' ');
}
function frame(host,times,lo,hi,h,yText) {
  const w = Math.max(290,host.clientWidth || 720);
  const left = 12, right = w-72, top = 14, bottom = h-35;
  const gap = hi-lo || Math.abs(hi)*.002 || 1;
  lo -= gap*.10; hi += gap*.10;
  if(hi===lo) hi = lo+1;
  const n = times.length;
  const x = i => left + (right-left)*(i+.5)/n;
  const y = v => top + (bottom-top)*(hi-v)/(hi-lo);
  const svg = S('svg',{viewBox:'0 0 '+w+' '+h,width:w,height:h,'aria-hidden':'true'});
  for(let j=0;j<=4;j++) {
    const yp = top+(bottom-top)*j/4;
    const p = hi-(hi-lo)*j/4;
    svg.append(S('line',{x1:left,y1:yp,x2:right,y2:yp,stroke:palette.grid}),
      S('text',{x:right+8,y:yp+4,fill:palette.text,'font-size':11},yText(p)));
  }
  const ticks=Math.min(w<530?3:6,n);
  const clockTicks=times.at(-1)-times[0] <= 3*86_400_000;
  for(let j=0;j<ticks;j++) {
    const i = Math.round(j*(n-1)/Math.max(1,ticks-1));
    const xp = i===0 ? left : i===n-1 ? right : x(i);
    svg.append(S('line',{x1:xp,y1:top,x2:xp,y2:bottom,stroke:palette.grid,'stroke-dasharray':'3 5'}),
      S('text',{x:xp,y:bottom+21,fill:palette.text,'font-size':11,'text-anchor':i===0?'start':i===n-1?'end':'middle'},(clockTicks?shortClock:dateLabel).format(times[i])));
  }
  return {svg,x,y,w,left,right,top,bottom,h};
}
function samplePositions(n,max) {
  if(n<=max) return Array.from({length:n},(_,i)=>i);
  return Array.from({length:max},(_,i)=>Math.round(i*(n-1)/(max-1)));
}

export function paintPrices(host,bars,cursorCaption) {
  host.replaceChildren();
  if(!bars.length) { cursorCaption.textContent='暂无数据'; return; }
  let low=Infinity,high=-Infinity;
  for(const b of bars) { low=Math.min(low,b.low); high=Math.max(high,b.high); }
  const f=frame(host,bars.map(b=>b.time),low,high,host.clientWidth<500?270:344,p=>new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:3}).format(p));
  const step=(f.right-f.left)/bars.length;
  const showCandles=step>=3.1;
  if (showCandles) {
    const candleWidth=Math.max(2,Math.min(14,step*.61));
    bars.forEach((b,i)=>{
      const x=f.x(i), top=f.y(Math.max(b.close,b.open)), bot=f.y(Math.min(b.close,b.open)), color=b.close>=b.open?palette.up:palette.down;
      f.svg.append(S('line',{x1:x,x2:x,y1:f.y(b.high),y2:f.y(b.low),stroke:color}),
        S('rect',{x:x-candleWidth/2,y:top,width:candleWidth,height:Math.max(1.1,bot-top),fill:color,rx:1}));
    });
  } else {
    const points=samplePositions(bars.length,Math.round(f.w*1.3)).map(i=>[f.x(i),f.y(bars[i].close)]);
    const last=points.at(-1), start=points[0];
    f.svg.append(S('path',{d:pathData(points)+' L '+last[0]+' '+f.bottom+' L '+start[0]+' '+f.bottom+' Z',fill:'#5bdcba',opacity:.09}),
      S('path',{d:pathData(points),fill:'none',stroke:palette.up,'stroke-width':2,'stroke-linejoin':'round'}));
  }
  const cross=S('line',{stroke:'#d2dfed','stroke-width':1,'stroke-dasharray':'4 4',y1:f.top,y2:f.bottom,opacity:.7});
  const dot=S('circle',{r:4,stroke:'#0f1722','stroke-width':2,fill:'#f2f7fb'});
  f.svg.append(cross,dot);
  let at=bars.length-1;
  function select(index) {
    at=Math.max(0,Math.min(bars.length-1,index));
    const b=bars[at], x=f.x(at);
    cross.setAttribute('x1',x);cross.setAttribute('x2',x);
    dot.setAttribute('cx',x);dot.setAttribute('cy',f.y(b.close));
    cursorCaption.textContent=timeText(b.time)+' · 开 '+price(b.open)+'　高 '+price(b.high)+'　低 '+price(b.low)+'　收 '+price(b.close);
  }
  f.svg.addEventListener('pointermove',(event)=>{
    const r=f.svg.getBoundingClientRect();
    select(Math.floor(((event.clientX-r.left)/r.width*f.w-f.left)/step));
  });
  f.svg.addEventListener('pointerdown',(event)=>{
    const r=f.svg.getBoundingClientRect();
    select(Math.floor(((event.clientX-r.left)/r.width*f.w-f.left)/step));
  });
  host.onkeydown=(event)=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    select(event.key==='Home'?0:event.key==='End'?bars.length-1:at+(event.key==='ArrowLeft'?-1:1));
  };
  host.replaceChildren(f.svg);
  select(at);
  return showCandles ? 'K 线' : '收盘线（点位抽样）';
}

export function paintEquity(host,variants) {
  if(!variants.length) { host.replaceChildren(); return; }
  let lo=Infinity,hi=-Infinity;
  for(const v of variants) for(const p of v.curve) { lo=Math.min(lo,p.value); hi=Math.max(hi,p.value); }
  const first=variants[0].curve;
  const f=frame(host,first.map(p=>p.time),lo,hi,230,n=>new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:2}).format(n));
  for(const v of [...variants].reverse()) {
    const idx=['plain','weekly','hold','cash'].indexOf(v.mode);
    const points=samplePositions(v.curve.length,Math.round(f.w*1.3)).map(i=>[f.x(i),f.y(v.curve[i].value)]);
    const line=S('path',{d:pathData(points),fill:'none',stroke:colors[idx],'stroke-width':idx<2?2.4:1.5,'stroke-linejoin':'round'});
    if(v.mode==='cash') line.setAttribute('stroke-dasharray','5 4');
    f.svg.append(line);
  }
  host.replaceChildren(f.svg);
}
