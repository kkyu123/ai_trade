export const DAY = 86_400_000;
export const MAX_BYTES = 8 * 1024 * 1024;
const MAX_BARS = 20_000;
const MIN_PRICE = 1e-12;
const MAX_PRICE = 1e12;
const minDate = Date.UTC(1900, 0, 1);
const maxDate = Date.UTC(2200, 0, 1);
const N = (n) => typeof n === 'number' ? n :
  typeof n === 'string' && n.trim() !== '' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(n.trim())
    ? Number(n) : NaN;
const validPrice = (n) => Number.isFinite(n) && n >= MIN_PRICE && n <= MAX_PRICE;
const fail = (message) => { throw new Error(message); };

function validDay(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function timeMs(raw) {
  const text = String(raw ?? '').trim();
  let t;
  if (/^\d{10}$/.test(text)) t = Number(text) * 1000;
  else if (/^\d{13}$/.test(text)) t = Number(text);
  else {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/i.exec(text);
    if (!match || !validDay(+match[1], +match[2], +match[3])) {
      fail('时间需要 YYYY-MM-DD、带 Z/偏移量的 ISO 日期时间，或 10 位秒 / 13 位毫秒时间戳。');
    }
    const iso = text.replace(' ', 'T');
    t = Date.parse(match[4] ? iso : iso + 'T00:00:00Z');
  }
  if (!(t >= minDate && t < maxDate)) fail('时间超出支持范围（1900–2199）。');
  return t;
}

export function localBounds(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) fail('请填写两个有效的窗口日期。');
  const start = timeMs(from + 'T00:00:00+08:00');
  const end = timeMs(to + 'T00:00:00+08:00') + DAY - 1;
  if (start > end) fail('起始日期晚于结束日期。');
  return { start, end };
}

const aliases = {
  time: ['time', 't', 'ts', 'timestamp', 'timestamp_ms', 'datetime', 'date', 'open_time', 'opentime', '时间', '日期', '时间戳'],
  open: ['open', 'o', '开盘', '开盘价'], high: ['high', 'h', '最高', '最高价'],
  low: ['low', 'l', '最低', '最低价'], close: ['close', 'c', '收盘', '收盘价'],
  volume: ['volume', 'v', '成交量'],
};
const lookup = new Map(Object.entries(aliases).flatMap(([k, names]) => names.map(n => [n, k])));
const keyOf = (k) => lookup.get(String(k).trim().toLowerCase());

function splitCsv(text) {
  const head = text.split(/\r?\n/, 1)[0];
  const delimiter = head.includes('\t') ? '\t' : head.includes(',') ? ',' : ';';
  const rows = [];
  let row = [], field = '', quoted = false, quotedEnd = false;
  function append() { row.push(field); field = ''; quotedEnd = false; }
  function finish() { append(); if (row.some(x => x.trim() !== '')) rows.push(row); row = []; }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; quotedEnd = true; }
    } else if (c === delimiter) append();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      finish();
    } else if (c === '"' && !field && !quotedEnd) quoted = true;
    else if (quotedEnd && c === ' ') continue;
    else if (quotedEnd || c === '"') fail('CSV 引号格式不正确。');
    else field += c;
    if (rows.length > MAX_BARS + 1) fail('单组最多导入 20,000 根 K 线。');
  }
  if (quoted) fail('CSV 存在未闭合的引号。');
  if (field || row.length) finish();
  return rows;
}

function fromCsv(text) {
  const [header, ...rows] = splitCsv(text);
  if (!header) fail('CSV 没有表头。');
  const keys = header.map(keyOf);
  const named = keys.filter(Boolean);
  if (new Set(named).size !== named.length) fail('CSV 有重复字段。');
  if (['time','open','high','low','close'].some(k => !keys.includes(k))) {
    fail('表头至少包含 time、open、high、low、close（也支持中文列名）。');
  }
  return rows.map((row, i) => {
    if (row.length !== header.length) fail('CSV 第 ' + (i + 2) + ' 条记录列数不符。');
    return Object.fromEntries(row.flatMap((v, col) => keys[col] ? [[keys[col],v]] : []));
  });
}

export function normalizeBars(rows) {
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > MAX_BARS) fail('每组行情需要 2–20,000 根 K 线。');
  const result = rows.map((r, i) => {
    const label = 'K 线第 ' + (i + 1) + ' 条';
    let values;
    if (Array.isArray(r)) {
      if (r.length < 5) fail(label + '缺少时间和 OHLC。');
      values = Object.fromEntries(['time','open','high','low','close','volume'].map((k, n) => [k, r[n]]));
    } else if (r && typeof r === 'object') {
      values = Object.fromEntries(Object.entries(r).flatMap(([k,v]) => keyOf(k) ? [[keyOf(k),v]] : []));
    } else fail(label + '格式错误。');
    let time;
    try { time = timeMs(values.time); }
    catch (e) { fail(label + '：' + e.message); }
    const [open,high,low,close] = ['open','high','low','close'].map(k => N(values[k]));
    if (![open,high,low,close].every(validPrice) || low > Math.min(open,close) || high < Math.max(open,close)) {
      fail(label + '：OHLC 需为正数，最低价≤开/收盘且最高价≥开/收盘。');
    }
    const volume = values.volume == null || String(values.volume).trim() === '' ? null : N(values.volume);
    if (volume !== null && (!Number.isFinite(volume) || volume < 0)) fail(label + '：成交量格式无效。');
    return { time, open, high, low, close, volume };
  }).sort((a,b) => a.time-b.time);
  if (result.some((b,i) => i && result[i-1].time === b.time)) fail('发现重复开盘时刻。请按数据源口径去重后重新导入。');
  return result;
}

export function intervalOf(bars) {
  const steps = bars.slice(1).map((r,i) => r.time-bars[i].time).sort((a,b) => a-b);
  const typical = steps[Math.floor((steps.length-1)/2)];
  if (typical >= DAY * 0.99 && typical <= DAY * 1.01) return '1d';
  if (typical >= DAY*6.99 && typical <= DAY*7.01) return '1w';
  const mins = typical / 60_000;
  if (Number.isInteger(mins) && mins > 0 && mins < 1440) {
    return mins % 60 === 0 ? (mins/60) + 'h' : mins + 'm';
  }
  return '不规则';
}

const candlesOf = (d) => Array.isArray(d) ? d : d?.candles ?? d?.bars ?? d?.c;
const short = (val, fallback) => typeof val === 'string' && val.trim() ? val.trim().slice(0, 90) : fallback;

export function importMarket(input, name = '本地文件') {
  const text = input.replace(/^\uFEFF/u,'').trim();
  if (!text) fail('文件为空。');
  let datasets;
  if (/^[{[]/.test(text)) {
    let json;
    try { json = JSON.parse(text); } catch { fail('JSON 格式不完整或包含无效值。'); }
    if (Array.isArray(candlesOf(json))) datasets = [[short(json?.symbol, short(name,'本地文件')), json]];
    else if (json && typeof json === 'object') {
      datasets = Object.entries(json).filter(([,d]) => d && !Array.isArray(d) && Array.isArray(candlesOf(d)));
    }
    if (!datasets?.length) fail('JSON 需包含 K 线数组、candles/bars/c，或 Trader-Archives 的多标的行情结构。');
  } else datasets = [[short(name,'本地文件'), fromCsv(text)]];
  if (datasets.length > 60) fail('每个文件最多放 60 组标的。');
  let combined = 0;
  return datasets.map(([key, doc], i) => {
    let bars;
    try { bars = normalizeBars(candlesOf(doc)); }
    catch(e) { fail(short(key,'数据组') + '：' + e.message); }
    combined += bars.length;
    if (combined > 150_000) fail('文件合计 K 线超过 150,000 根。');
    return {
      id: 'import-' + i, label: short(doc?.symbol ?? doc?.pair, short(key,'本地行情')),
      detail: short(key, short(name,'本地文件')), source: short(doc?.source, '本地文件：' + short(name,'未命名')),
      interval: intervalOf(bars), kind: 'imported', bars,
    };
  });
}

const weekStart = (t) => {
  const d = Math.floor(t / DAY);
  return d - ((d + 3) % 7 + 7) % 7;
};
const rangedInt = (n, lo, hi, msg) => Number.isInteger(n) && n >= lo && n <= hi ? n : fail(msg);

export function breakoutSignals(bars, { entry = 20, exit = 10, week = 20, daily = true } = {}) {
  rangedInt(entry,2,250,'入场回看需为 2–250 根。');
  rangedInt(exit,2,250,'出场回看需为 2–250 根。');
  rangedInt(week,2,52,'周均线需为 2–52 周。');
  let w = null, end = null, count = 0, firstWeek = true;
  const history = [];
  return bars.map((bar,i) => {
    if (daily) {
      const start = weekStart(bar.time);
      if (w !== start) {
        if (w !== null) {
          if (start - w !== 7 || count < 3) history.length = 0;
          else if (!firstWeek) {
            history.push(end);
            if (history.length > week) history.shift();
          }
          firstWeek = false;
        }
        w = start; count = 0;
      }
      count++;
      end = bar.close;
    }
    const entryReady = i >= entry;
    const weekReady = daily && history.length === week;
    return {
      entry: entryReady && bar.close > Math.max(...bars.slice(i-entry,i).map(b => b.high)),
      exit: i >= exit && bar.close < Math.min(...bars.slice(i-exit,i).map(b => b.low)),
      weekReady,
      weekly: weekReady && history.at(-1) > history.reduce((a,b) => a+b,0)/week,
    };
  });
}

function run(bars, flags, first, last, config) {
  const { mode, fee, delay, starting } = config;
  let cash = starting, units = 0, peak = starting, value = starting, dd = 0, exposure = 0, costs = 0, pending = null;
  const trades = [], curve = [];
  function enter(bar, signal) {
    units = cash/(bar.open*(1+fee));
    const cost = units*bar.open*fee;
    costs += cost;
    pending = { entryTime: bar.time, entryRef: bar.open, entrySignalTime: signal ?? null, openCost: cost, size: units };
    cash = 0;
  }
  function leave(bar, price, signal, reason) {
    const closeCost = units*price*fee;
    costs += closeCost;
    const net = units*(price-pending.entryRef)-pending.openCost-closeCost;
    trades.push({ ...pending, exitTime: bar.time, exitRef: price, exitSignalTime: signal ?? null, closeCost, net, reason });
    cash = units*price-closeCost;
    units = 0; pending = null;
  }
  for (let i = first; i <= last; i++) {
    const bar = bars[i];
    const s = i-delay;
    if (mode === 'hold' && i === first) enter(bar,null);
    if ((mode === 'plain' || mode === 'weekly') && s >= first) {
      if (units && flags[s].exit) leave(bar,bar.open,bars[s].time,'规则退出');
      else if (!units && flags[s].entry && (mode === 'plain' || flags[s].weekly)) enter(bar,bars[s].time);
    }
    if (units) {
      exposure++;
      if (i === last) leave(bar,bar.close,null,'窗口末结算');
    }
    value = cash + units*bar.close;
    peak = Math.max(peak,value);
    dd = Math.max(dd,1-value/peak);
    curve.push({ time: bar.time, value });
  }
  return { mode, starting, value, net: value-starting, returnPct: 100*(value/starting-1), drawdownPct: 100*dd,
    exposure, windowBars: last-first+1, costs, trades, curve };
}

export function replay(bars, options = {}) {
  const { entry = 20, exit = 10, week = 20, bp = 10, delay = 1, starting = 10000,
    start = -Infinity, end = Infinity, dropLast = false, daily = intervalOf(bars) === '1d' } = options;
  if (!Number.isFinite(bp) || bp < 0 || bp > 1000) fail('单边摩擦需在 0–1000 bp 之间。');
  rangedInt(delay,1,2,'成交延迟选 1 或 2 根。');
  if (!Number.isFinite(starting) || starting < 1 || starting > MAX_PRICE) fail('模拟起始金额需在 1–1 万亿之间。');
  const flags = breakoutSignals(bars,{ entry,exit,week,daily });
  const first = bars.findIndex(b=>b.time>=start && b.time<=end);
  const last = Math.min(bars.findLastIndex(b=>b.time<=end),bars.length-(dropLast?2:1));
  if (first < 0 || last - first < 2) fail('该窗口至少需要 3 根可回放 K 线。');
  if (last - delay < Math.max(first,entry,exit)) fail('入场与退出回看未完成预热。请增加历史数据、扩大窗口或缩短参数。');
  const weeklyReady = daily && flags.slice(first,last-delay+1).some(s=>s.weekReady);
  const modes = ['plain', ...(weeklyReady ? ['weekly'] : []), 'hold','cash'];
  const variants = modes.map(mode => run(bars, flags, first, last, { mode, fee:bp/10000, delay, starting }));
  return { first: bars[first].time, last: bars[last].time, variants, weeklyReady, daily };
}

export function measureRisk(input) {
  const { direction } = input;
  if (!['long','short'].includes(direction)) fail('请选择做多或做空。');
  const [capital,riskPct,entry,stop,target,bp,carry,gap,step,capPct] =
    ['capital','riskPct','entry','stop','target','bp','carry','gap','step','capPct'].map(k=>N(input[k]));
  if (![entry,stop,target].every(validPrice)) fail('入场、止损、目标价均需为正数。');
  const s = direction === 'long' ? 1 : -1;
  if (!(s*(stop-entry)<0 && s*(target-entry)>0)) fail(direction==='long' ? '做多时须满足：止损 < 入场 < 目标。' : '做空时须满足：目标 < 入场 < 止损。');
  if (!(capital>=1 && capital<=MAX_PRICE && riskPct>0 && riskPct<=100 && capPct>0 && capPct<=1000 && step>=1e-8 && step<=1e8)) {
    fail('检查模拟权益、风险百分比、名义价值上限和数量步长。');
  }
  if (![bp,carry,gap].every(x=>Number.isFinite(x) && x>=0 && x<=1000)) fail('费用、持有成本和跳空均需在 0–1000 bp 之间。');
  const cost = bp/10000, holding = carry/10000;
  const pnlUnit = (price) => s*(price-entry) - cost*(entry+price) - holding*entry;
  const maxRisk = capital*riskPct/100;
  const maxNotional = capital*capPct/100;
  const lossUnit = -pnlUnit(stop);
  const maxUnits = Math.min(maxRisk/lossUnit,maxNotional/entry);
  if (!Number.isSafeInteger(Math.floor(maxUnits/step))) fail('数量精度超出范围，请增大步长或降低名义上限。');
  const quantity = Number((Math.floor(maxUnits/step)*step).toPrecision(15));
  const stressPrice = stop*(1-s*gap/10000);
  const reward = pnlUnit(target)*quantity;
  const loss = lossUnit*quantity;
  return {
    direction, maxRisk, maxNotional, quantity, lossUnit, stopLoss: loss, reward, rr: quantity ? reward/loss : null,
    stressPrice, stressLoss: -pnlUnit(stressPrice)*quantity,
    breakEven: (s+cost+holding)*entry/(s-cost),
    notional: quantity*entry, capBinds: maxNotional/entry < maxRisk/lossUnit,
  };
}
