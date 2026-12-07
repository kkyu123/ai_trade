// Public, fixed-origin ingestion. No client-supplied URLs, values or timestamps.
export function createGoldMacroService(core,{fetcher=globalThis.fetch,clock=Date.now}={}) {
  const day=86_400_000, minute=60_000, key='watch/gold-macro-v1.json';
  const urls={
    blsIcs:'https://www.bls.gov/schedule/news_release/bls.ics',
    beaIcs:'https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics',
    fed:core.topics.fomc.calendar,
    treasury:'https://www.treasurydirect.gov/TA_WS/securities/announced?format=json',
    treasuryResults:'https://www.treasurydirect.gov/TA_WS/securities/auctioned?format=json',
    fiscal:'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/auctions_query'
  };
  const series={
    payroll:['CES0000000001','PAYEMS'], unemployment:['LNS14000000','UNRATE'],
    cpi:['CUUR0000SA0','CPIAUCNS'], coreCpi:['CUUR0000SA0L1E','CPILFENS'], cpiSa:['CUSR0000SA0','CPIAUCSL'],
    pce:[null,'PCEPI'], corePce:[null,'PCEPILFE']
  };
  const studyMetrics={jobs:['net'],cpi:['mom'],pce:['core-pce-mom'],fomc:['fed-range'],auction10:['high-yield','cover'],auction30:['high-yield','cover']};
  const own=(o,k)=>Object.hasOwn(o??{},k);
  const num=v=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(v.trim())?+v:null;
  const round=(v,d=1)=>v===null?null:+v.toFixed(d);
  const iso=t=>new Date(t).toISOString();
  const date=(y,m,d)=>String(y)+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
  const textOf=html=>String(html).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ')
    .replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|#160);/ig,' ').replace(/&(?:ndash|mdash|#8211|#8212);/ig,'–')
    .replace(/&(?:minus|hyphen|#8208|#8209|#8722);/ig,'-').replace(/&frac14;/ig,'¼').replace(/&frac12;/ig,'½').replace(/&frac34;/ig,'¾')
    .replace(/\s+/g,' ').trim();
  const refMonth=string=>{
    const m=String(string).match(/\b([A-Za-z]{3,9})\.?\s+(\d{4})\b/);
    const mon=m&&core.monthNum(m[1]);
    return mon?date(+m[2],mon,1).slice(0,7):null;
  };
  function icsDate(line) {
    const m=line?.match(/^(DTSTART[^:]*):(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
    if(!m) return null;
    const dd=m[2]+'-'+m[3]+'-'+m[4], hhmm=m[5]+':'+m[6];
    if(m[8]) {
      const t=dd+'T'+hhmm+':'+m[7]+'Z';
      return core.isInstant(t)&&iso(Date.parse(t))===dd+'T'+hhmm+':'+m[7]+'.000Z'?iso(Date.parse(t)):null;
    }
    return core.etTimestamp(dd,hhmm);
  }
  function parseIcs(input, provider) {
    const out=[];
    for(const [,body] of String(input).replace(/\r?\n[ \t]/g,'').matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)) {
      if(/(?:^|\n)STATUS:CANCELLED/i.test(body)) continue;
      const lines=body.split(/\r?\n/);
      const s=lines.find(x=>/^SUMMARY[:;]/i.test(x))?.replace(/^[^:]*:/,'').replace(/\\,/g,',')??'';
      const kind=provider==='bea'&&/^Personal Income and Outlays\b/i.test(s)?'pce'
        :provider==='bls'&&/^Employment Situation\b/i.test(s)?'jobs'
        :provider==='bls'&&/^Consumer Price Index\b/i.test(s)?'cpi':null;
      const period=refMonth(s),at=icsDate(lines.find(x=>/^DTSTART[:;]/i.test(x)));
      if(!kind||!period||!at) continue;
      // Combined shutdown reports are not a normal monthly publication.
      if(kind==='pce'&&/[A-Za-z]+\s+and\s+[A-Za-z]+\s+\d{4}/i.test(s)) continue;
      const releaseUrl=kind==='pce'?beaRelease(period,at):null;
      const e=core.event({kind,period,at,releaseUrl});
      if(e) out.push(e);
    }
    return out;
  }
  function parseBlsTable(html,kind) {
    const out=[];
    for(const [tr] of String(html).matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
      const td=[...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>textOf(m[1]));
      if(td.length!==3) continue;
      const period=refMonth(td[0]), d=td[1].match(/([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
      const h=core.clock12(td[2]), m=d&&core.monthNum(d[1]);
      const at=m&&h?core.etTimestamp(date(+d[3],m,+d[2]),h):null;
      const e=at&&period?core.event({kind,period,at}):null;
      if(e) out.push(e);
    }
    return out;
  }
  function parseFedCalendar(html) {
    const out=[];
    const sections=[...String(html).matchAll(/(\d{4})\s+FOMC Meetings\b/gi)];
    for(let i=0;i<sections.length;i++) {
      const tag=sections[i], year=+tag[1], section=html.slice(tag.index,sections[i+1]?.index??html.length);
      const rows=[...section.matchAll(/<div\b[^>]*class="[^"]*\bfomc-meeting__month\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<div\b[^>]*class="[^"]*\bfomc-meeting__date\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)];
      for(let j=0;j<rows.length;j++) {
        const row=rows[j], months=textOf(row[1]).split(/[\/–-]/).map(core.monthNum).filter(Boolean);
        const days=textOf(row[2]).match(/\b\d{1,2}\b/g)?.map(Number);
        if(!months.length||!days?.length) continue;
        const content=section.slice(row.index+row[0].length,rows[j+1]?.index??section.length);
        const linked=content.match(/href="(\/newsevents\/pressreleases\/monetary(\d{4})(\d{2})(\d{2})a\.htm)"/i);
        const scheduled=date(year,months.at(-1),days.at(-1));
        const confirmed=linked?linked[2]+'-'+linked[3]+'-'+linked[4]:null;
        if(confirmed&&confirmed!==scheduled) continue;
        const at=core.etTimestamp(scheduled,'14:00');
        if(!at) continue;
        const isDecember26=scheduled==='2026-12-09';
        const calendar=isDecember26?'https://www.federalreserve.gov/newsevents/2026-december.htm':urls.fed;
        const releaseUrl=linked?'https://www.federalreserve.gov'+linked[1]:
          'https://www.federalreserve.gov/newsevents/pressreleases/monetary'+scheduled.replace(/-/g,'')+'a.htm';
        const e=core.event({kind:'fomc',period:scheduled,at,timing:linked||isDecember26?'release':'usual',calendar,releaseUrl});
        if(e) out.push(e);
      }
    }
    return out;
  }
  function parseTreasuryRows(input,fiscal=false) {
    const out=[];
    const entries=fiscal?input?.data:input;
    if(!Array.isArray(entries)) return out;
    for(const x of entries) {
      const term=fiscal?x.original_security_term:x.originalSecurityTerm;
      const securityType=fiscal?x.security_type:x.securityType;
      if(term==='10-Year'&&securityType!=='Note'||term==='30-Year'&&securityType!=='Bond'||!['10-Year','30-Year'].includes(term)) continue;
      if((fiscal?x.inflation_index_security:x.inflationProtected)!=='No') continue;
      const period=String(fiscal?x.auction_date:x.competitiveAuctionCloseDate).slice(0,10);
      const h=core.clock12(fiscal?x.closing_time_comp:x.competitiveAuctionCloseTime);
      if(!h||!/^[A-Z0-9]{9}$/.test(x.cusip??'')) continue;
      const e=core.event({kind:term==='10-Year'?'auction10':'auction30',period,at:core.etTimestamp(period,h),timing:'bid-close',ref:x.cusip});
      if(!e) continue;
      out.push({e,yield:num(fiscal?x.high_yield:x.highYield),cover:num(fiscal?x.bid_to_cover_ratio:x.bidToCoverRatio),
        announcedAt:!fiscal?String(x.announcementDate??'').slice(0,10):null,
        source:fiscal?'https://fiscaldata.treasury.gov/datasets/treasury-securities-auctions-data/':urls.treasuryResults});
    }
    return out;
  }
  function parseBlsSeries(body,id) {
    const rows=body?.status==='REQUEST_SUCCEEDED'?body.Results?.series?.find(x=>x.seriesID===id)?.data:null;
    if(!Array.isArray(rows)) return new Map();
    return new Map(rows.filter(x=>/^\d{4}$/.test(x.year)&&/^M(0[1-9]|1[0-2])$/.test(x.period)&&num(x.value)!==null)
      .map(x=>[x.year+'-'+x.period.slice(1),num(x.value)]));
  }
  function parseFredCsv(body,id) {
    const ls=String(body).trim().split(/\r?\n/), header=ls.shift()?.replace(/^\uFEFF/,'').split(',');
    const i=header?.indexOf(id)??-1;
    if(i<1||!['observation_date','DATE'].includes(header?.[0])) return new Map();
    const out=new Map();
    for(const line of ls) {
      const p=line.split(','), v=num(p[i]);
      if(/^\d{4}-(?:0[1-9]|1[0-2])-01$/.test(p[0])&&v!==null) out.set(p[0].slice(0,7),v);
    }
    return out;
  }
  function beaRelease(period,at) {
    const [y,m]=period.split('-');
    return 'https://www.bea.gov/news/'+core.etDay(Date.parse(at)).slice(0,4)+'/personal-income-and-outlays-'+core.months[+m-1].toLowerCase()+'-'+y;
  }
  function parseBeaRelease(html,period) {
    const title=[...String(html).matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)]
      .map(m=>textOf(m[1])).find(s=>/^Personal Income and Outlays\b/i.test(s)&&refMonth(s)===period);
    if(!title) return null;
    const clean=textOf(html);
    const monthly=clean.match(/From the preceding month,\s*(the PCE price index[\s\S]{0,460}?)(?=From the same month one year ago|Personal Income and Related Measures|$)/i)?.[1]??'';
    const yearly=clean.match(/From the same month one year ago,\s*(the PCE price index[\s\S]{0,530}?)(?=Personal Income and Related Measures|Table [0-9]|$)/i)?.[1]??'';
    function changes(para) {
      const matches=[...para.matchAll(/\b(increased|decreased|rose|fell|declined|was unchanged|was flat)(?:\s+(?:by\s+)?(\d+(?:\.\d+)?)\s+percent)?/gi)].slice(0,2);
      return matches.map(m=>/^was/i.test(m[1])?0:m[2]===undefined?null:/decreased|fell|declined/i.test(m[1])?-Number(m[2]):Number(m[2]));
    }
    const [headYoY,coreYoY]=changes(yearly),[headMoM,coreMoM]=changes(monthly);
    return [headYoY,coreYoY,headMoM,coreMoM].some(v=>Number.isFinite(v))?{headYoY,coreYoY,headMoM,coreMoM}:null;
  }
  function parseFedRange(html) {
    const clean=textOf(html).replace(/[\u2010-\u2015\u2212]/g,'-').replace(/\s+/g,' ');
    if(!/FOMC statement/i.test(clean)) return null;
    const token='(?:\\d+/\\d+|\\d+(?:\\.\\d+|[- ]\\d+/\\d+|[¼½¾])?|[¼½¾])';
    const pre='(?:by\\s+(?:the equivalent of\\s+)?(?:'+token+'|(?:one|a)[ -]quarter|(?:one|a)[ -]half)\\s+(?:of a\\s+)?(?:percentage points?|basis points?)\\s+to|at|to|of)';
    const m=clean.match(new RegExp('target range for the federal funds rate\\s+'+pre+'\\s+('+token+')\\s*(?:percent\\s*)?(?:to|-)\\s*('+token+')\\s*percent','i'));
    if(!m) return null;
    const rate=s=>{
      const f=s.match(/^(?:(\d+)[- ])?(\d+)\/(\d+)$/), uni=s.match(/^(\d*)([¼½¾])$/);
      return f?+(f[1]??0)+(+f[2]/+f[3]):uni?+uni[1]+({'¼':.25,'½':.5,'¾':.75}[uni[2]]):num(s);
    };
    const low=rate(m[1]), high=rate(m[2]);
    return low!==null&&high!==null&&low>=0&&low<high&&high<=25?[low,high]:null;
  }
  const rate=(m,t,prev)=>m.has(t)&&m.has(prev)&&m.get(prev)>0?round((m.get(t)/m.get(prev)-1)*100):null;
  const diff=(m,t,prev)=>m.has(t)&&m.has(prev)?round(m.get(t)-m.get(prev),1):null;
  const obs=(period,value,source)=>({period,value,source});
  const isAuction=k=>k==='auction10'||k==='auction30';
  const lanes=['jobs','cpi','pce','fomc','auction10','auction30'];
  const goodSnapshot=v=>v?.version===1&&Array.isArray(v.events)&&v.events.length<=300&&v.events.every(e=>own(core.topics,e?.kind)&&core.isInstant(e.at));

  function runContext(now) {
    const req=new Map();
    const read=(u)=>{
      if(!core.officialUrl(u)) return Promise.reject(new Error('Unexpected source host'));
      if(!req.has(u)) req.set(u,(async()=>{
        const r=await fetcher(u,{headers:{Accept:'*/*'},signal:AbortSignal.timeout(5500),redirect:'follow'});
        if(!r.ok||r.url&&!core.officialUrl(r.url)||Number(r.headers.get('content-length'))>3_800_000) throw new Error('Official source temporarily unavailable');
        const text=await r.text();
        if(text.length>3_800_000) throw new Error('Unexpected source response size');
        return text;
      })());
      return req.get(u);
    };
    const pick=async(u,parse)=>{try {return parse(await read(u));} catch {return null;}};
    const fed=()=>pick(urls.fed,parseFedCalendar);
    const treasury=(which='treasury')=>pick(urls[which],s=>parseTreasuryRows(JSON.parse(s)));
    const bea=()=>pick(urls.beaIcs,s=>parseIcs(s,'bea'));
    const bls=async()=>{
      const ics=(await pick(urls.blsIcs,s=>parseIcs(s,'bls')))??[];
      const a=await Promise.all(['jobs','cpi'].map(async kind=>{
        const listed=ics.filter(e=>e.kind===kind);
        if(listed.some(e=>Date.parse(e.at)>now)) return listed;
        const u=core.topics[kind].calendar;
        return (await pick(u,s=>parseBlsTable(s,kind)))?.filter(Boolean)??listed;
      }));
      return a.flat();
    };
    const table=async([bid,fid],wanted)=>{
      const fredSource='https://fred.stlouisfed.org/series/'+fid;
      const blsUrl=bid?'https://api.bls.gov/publicAPI/v2/timeseries/data/'+bid:null;
      const [b,f]=await Promise.all([
        blsUrl?pick(blsUrl,s=>parseBlsSeries(JSON.parse(s),bid)):null,
        pick('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+fid,s=>parseFredCsv(s,fid))
      ]);
      // Never join two different revisions of the same series in a calculation.
      const m=b?.has(wanted)&&b.has(core.shiftMonth(wanted,-12))?b:
        f?.has(wanted)?f:b?.size?b:f??new Map();
      return {m,source:m===b?blsUrl:fredSource};
    };
    const fiscal=()=>{
      const since=core.shiftMonth(core.etDay(now).slice(0,7),-17)+'-01';
      const query=new URLSearchParams({
        filter:'original_security_term:in:(10-Year,30-Year),inflation_index_security:eq:No,auction_date:gte:'+since,
        fields:'auction_date,original_security_term,security_type,cusip,high_yield,bid_to_cover_ratio,closing_time_comp,inflation_index_security',
        sort:'-auction_date','page[size]':'80'
      });
      return pick(urls.fiscal+'?'+query,s=>parseTreasuryRows(JSON.parse(s),true));
    };
    return {now,pick,fed,treasury,bea,bls,table,fiscal};
  }
  function measureMonthly({k,label,unit,month,fn,t,places}) {
    const p=core.shiftMonth(month,-1), y=core.shiftMonth(month,-12);
    return core.measure(k,label,unit,fn(month),obs(p,fn(p),t.source),obs(y,fn(y),t.source),places);
  }
  async function getLane(ctx,kind,targets,all) {
    const result=(source,measures,complete=true)=>({syncedAt:iso(ctx.now),source,measures,complete});
    if(kind==='jobs'||kind==='cpi'||kind==='pce'){
      const newest=targets.at(-1).period;
      if(kind==='jobs'){
        const [pay,u]=await Promise.all([ctx.table(series.payroll,newest),ctx.table(series.unemployment,newest)]);
        return targets.map(e=>{
          const month=e.period;
          if(!pay.m.has(month)) return null;
          const d=(k,label,unit,fn,t,places)=>measureMonthly({k,label,unit,month,fn,t,places});
          return {...e,result:result(pay.source,[
            d('net','新增非农就业','thousand',m=>diff(pay.m,m,core.shiftMonth(m,-1)),pay),
            d('unemployment','失业率','percent',m=>u.m.get(m)??null,u),
            d('payroll-yoy','非农就业总量同比','percent',m=>rate(pay.m,m,core.shiftMonth(m,-12)),pay),
          ],u.m.has(month))};
        });
      }
      if(kind==='cpi'){
        const [h,k,s]=await Promise.all([ctx.table(series.cpi,newest),ctx.table(series.coreCpi,newest),ctx.table(series.cpiSa,newest)]);
        return targets.map(e=>{
          const month=e.period;
          if(!h.m.has(month)) return null;
          const d=(k,label,t,offset)=>measureMonthly({k,label,unit:'percent',month,t,fn:m=>rate(t.m,m,core.shiftMonth(m,offset))});
          return {...e,result:result(h.source,[d('headline','总体 CPI 同比',h,-12),d('core','核心 CPI 同比',k,-12),d('mom','总体 CPI 环比（季调）',s,-1)],k.m.has(month)&&s.m.has(month))};
        });
      }
      const [h,k,...press]=await Promise.all([ctx.table(series.pce,newest),ctx.table(series.corePce,newest),
        ...targets.map(e=>ctx.pick(e.releaseUrl??beaRelease(e.period,e.at),s=>parseBeaRelease(s,e.period)))]);
      return targets.map((e,i)=>{
        const month=e.period, pub=press[i];
        if(!pub&&!h.m.has(month)) return null;
        const d=(k,label,t,offset,actual)=>{
          const previous=core.shiftMonth(month,-1),year=core.shiftMonth(month,-12);
          const f=m=>rate(t.m,m,core.shiftMonth(m,offset));
          return core.measure(k,label,'percent',actual??f(month),obs(previous,f(previous),t.source),obs(year,f(year),t.source));
        };
        return {...e,result:result(pub?(e.releaseUrl??beaRelease(month,e.at)):h.source,[
          d('pce','总体 PCE 同比',h,-12,pub?.headYoY),d('core-pce','核心 PCE 同比',k,-12,pub?.coreYoY),
          d('core-pce-mom','核心 PCE 环比',k,-1,pub?.coreMoM)
        ],pub?.coreYoY!=null||k.m.has(month))};
      });
    }
    if(kind==='fomc') {
      const hist=(await ctx.fed())??[];
      const h=core.joinEvents(hist,all.filter(e=>e.kind==='fomc'));
      const get=e=>e?.releaseUrl?ctx.pick(e.releaseUrl,parseFedRange):null;
      return Promise.all(targets.map(async e=>{
        const previous=h.filter(x=>x.period<e.period).at(-1),anchor=core.yearAgoDate(e.period);
        const year=h.filter(x=>x.period<=anchor).at(-1);
        const [actual,prior,lastYear]=await Promise.all([get(e),get(previous),get(year)]);
        return actual?{...e,result:result(e.releaseUrl,[core.measure('fed-range','联邦基金目标区间','range',actual,
          obs(previous?.period,prior,previous?.releaseUrl),obs(year?.period,lastYear,year?.releaseUrl),2)])}:null;
      }));
    }
    if(isAuction(kind)){
      const [results,announced,historical]=await Promise.all([ctx.treasury('treasuryResults'),ctx.treasury(),ctx.fiscal()]);
      const records=new Map();
      for(const row of [...historical??[],...announced??[],...results??[]]){
        if(row.e.kind===kind&&row.yield!==null&&row.cover!==null&&row.cover>0&&Date.parse(row.e.at)<=ctx.now)records.set(row.e.id,row);
      }
      const chronological=[...records.values()].sort((a,b)=>a.e.at.localeCompare(b.e.at));
      return targets.map(e=>{
        const current=records.get(e.id);
        if(!current) return null;
        const prev=chronological.filter(r=>r.e.period<e.period).at(-1);
        const ym=core.shiftMonth(e.period.slice(0,7),-12), year=chronological.filter(r=>r.e.period.startsWith(ym)).at(-1);
        const comparable=(field,row)=>obs(row?.e.period,row?.[field],row?.source);
        return {...e,result:result(current.source,[
          core.measure('high-yield','得标最高收益率','auction-yield',current.yield,comparable('yield',prev),comparable('yield',year),3),
          core.measure('cover','投标倍数','ratio',current.cover,comparable('cover',prev),comparable('cover',year),2)
        ])};
      });
    }
    return [];
  }
  function targetsFor(events,kind,now,force) {
    return events.filter(e=>e.kind===kind&&Date.parse(e.at)<=now&&now-Date.parse(e.at)<=95*day&&
      (force||!e.result||e.result.complete===false&&now-Date.parse(e.at)<2*day||
        now-Date.parse(e.at)<20*minute&&!e.studyObservation)).slice(-5);
  }
  function shouldLane(targets,last,now) {
    if(!targets.length) return false;
    const latest=Date.parse(targets.at(-1).at), retry=Date.parse(last?.attemptedAt);
    const age=now-latest;
    const interval=age<4*minute?minute:age<30*minute?3*minute:age<6*60*minute?12*minute:6*60*minute;
    return !Number.isFinite(retry)||retry<latest||now-retry>=interval;
  }
  function due(v,now) {
    if(!goodSnapshot(v)) return true;
    if(!v.calendarCheckedAt||now-Date.parse(v.calendarCheckedAt)>=6*60*minute) return true;
    return lanes.some(k=>shouldLane(targetsFor(v.events,k,now,false),v.dataHealth?.[k],now));
  }
  async function sync(previous,now=clock(),force=false) {
    const ctx=runContext(now);
    const base=goodSnapshot(previous)?previous:{version:1,events:[]};
    let events=base.events, calendarCheckedAt=base.calendarCheckedAt??null;
    const calHealth={...base.calendarHealth}, dataHealth={...base.dataHealth};
    if(force||!calendarCheckedAt||now-Date.parse(calendarCheckedAt)>=6*60*minute){
      const cal=await Promise.all([
        ctx.bls(), ctx.bea(), ctx.fed(), ctx.treasury()
      ]);
      const batches={bls:cal[0],bea:cal[1],fed:cal[2],treasury:cal[3]?.filter(r=>r.announcedAt&&r.announcedAt<=core.etDay(now)).map(r=>r.e)};
      for(const [name,list] of Object.entries(batches)){
        calHealth[name]={attemptedAt:iso(now),ok:Boolean(list?.length),lastGoodAt:list?.length?iso(now):calHealth[name]?.lastGoodAt??null};
        events=core.joinEvents(events,list??[]);
      }
      calendarCheckedAt=iso(now);
    }
    events=events.filter(e=>{
      const at=Date.parse(e.at);
      return at>=now-(e.studyObservation||e.result?370:95)*day&&at<=now+420*day;
    });
    const checked=await Promise.all(lanes.map(async kind=>{
      const targets=targetsFor(events,kind,now,force);
      if(!targets.length||!force&&!shouldLane(targets,dataHealth[kind],now)) return [];
      const received=(await getLane(ctx,kind,targets,events)).filter(Boolean), observedAt=clock();
      const resolved=received.map(e=>{
        const at=Date.parse(e.at);
        if(e.studyObservation?.at===e.at||e.timing==='usual'||observedAt<at||observedAt>=at+20*minute)return e;
        const measures=studyMetrics[kind].map(key=>e.result.measures.find(m=>m.key===key));
        if(measures.some(m=>m?.actual==null||m.previous?.value==null))return e;
        // Preserve the first timely official observation, even if the calendar result is revised later.
        return {...e,studyObservation:{at:e.at,syncedAt:iso(observedAt),source:e.result.source,measures}};
      });
      const latest=targets.at(-1);
      const ok=resolved.some(e=>e.id===latest.id);
      dataHealth[kind]={attemptedAt:iso(now),ok,lastGoodAt:ok?iso(now):dataHealth[kind]?.lastGoodAt??null,pending:targets.length-resolved.length};
      return resolved;
    }));
    return {...base,version:1,timezone:'Asia/Shanghai',checkedAt:iso(now),calendarCheckedAt,calendarHealth:calHealth,dataHealth,
      events:core.joinEvents(events,checked.flat())};
  }
  let inFlight=null, memory=null;
  const json=(value,status=200,head=false)=>new Response(head?null:JSON.stringify(value),
    {status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
  async function readSnapshot(bucket,seed) {
    if(!bucket) return {entry:null, value:memory??seed,origin:memory?'live':'seed'};
    const entry=await bucket.get(key);
    if(!entry) return {entry:null,value:seed,origin:'seed'};
    const value=await entry.json();
    if(!goodSnapshot(value)) throw new Error('Invalid stored calendar snapshot');
    return {entry,value,origin:'live'};
  }
  async function route(request,{bucket,seed}={}) {
    const head=request.method==='HEAD';
    if(request.method!=='GET'&&!head)return json({error:'method not allowed'},405);
    try{
      const now=clock(),snap=await readSnapshot(bucket,seed),refreshNeeded=due(snap.value,now);
      if(!head&&(refreshNeeded||bucket&&!snap.entry)){
        if(!inFlight) inFlight=(async()=>{
          const value=refreshNeeded?await sync(snap.value,now):snap.value;
          if(!bucket){memory=value;return {value,origin:'live'};}
          const ok=await bucket.put(key,JSON.stringify(value),{onlyIf:snap.entry?{etagMatches:snap.entry.etag}:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:'application/json'}});
          return ok?{value,origin:'live'}:await readSnapshot(bucket,seed);
        })().finally(()=>{inFlight=null;});
        const saved=await inFlight;
        return json({...saved.value,origin:saved.origin});
      }
      return json({...snap.value,origin:snap.origin},200,head);
    }catch{
      return json({...seed,origin:'seed',degraded:true},503,head);
    }
  }
  return {sync,route,due,parse:{ics:parseIcs,blsCalendar:parseBlsTable,fedCalendar:parseFedCalendar,treasury:parseTreasuryRows,
    blsSeries:parseBlsSeries,fredCsv:parseFredCsv,beaRelease:parseBeaRelease,fedRange:parseFedRange}};
}
