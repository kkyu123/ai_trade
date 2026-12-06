# AI Trade · 交易研究台

把交易员工作台的行情观察、固定规则复盘和风险测算做成一个浏览器应用。

[在线交易研究台](https://kkyu-ai-trade.courageousflair7.chatgpt.site/) · [AI 医疗观察](https://kkyu-ai-trade.courageousflair7.chatgpt.site/healthcare.html) · [在线使用手册](https://kkyu-ai-trade.courageousflair7.chatgpt.site/guide.html)（使用创建站点的 ChatGPT 账号访问）。

- **行情总览**：默认自动取币安 XAUUSDT 永续标记价、指数、资金费和已收盘小时成交线；XAU/USD 与 BTC/USDT 留作对照。可见时标记价约 30 秒检查，K 线约 5 分钟检查，显示数据源时间与过期状态。
- **小时异动与 AI 龙头**：XAUUSDT 收盘绝对涨跌 ≥ 1% 或突破前 24 小时区间才标记异动；展示主动买量占比。TradingView 看板追踪 NVDA、AMD、AVGO、GOOGL 和半导体板块基准 SOXX。
- **AI 医疗观察**：美股、港股和 A 股共 8 家。收盘日线、行业相对强弱、量比，以及带一手出处的临床、支付、财报和付费合同。每天北京时间 07:30 检查，休市不重复推送旧收盘。
- **策略回放**：突破基线、完整周线过滤（仅日线）、同期持有、空仓；可调时间窗、成本和成交延迟，导出模拟成交。
- **风险测算**：线性标的多空情景、费用、名义上限、数量步长、净 R 和跳空压力。
- **详细手册**：[dist/guide.html](dist/guide.html)，启动后也可从顶部「使用手册」打开。

自动行情无需 API Key。币安 XAUUSDT 永续的交易 K 线与标记价分开显示；[Gold API](https://gold-api.com/docs) 与 [XAUS](https://xaus.com/api/) 提供的 XAU/USD 分时采样不是永续成交。网页自有报价在页签可见时请求，更新失败不以演示数据代替。

仍可切换到明确标识的合成样本，或导入有权使用的 CSV / TSV / JSON（含 Trader-Archives 多标的 K 线格式）。文件只在标签页处理，不同步，不发送真实订单。

## 本地启动

```sh
npm start
```

需要 Node.js 22+，无需 `npm install`。用浏览器打开本机 `http://127.0.0.1:4173/`。另开终端验证：

```sh
npm test
```

Windows PowerShell 7 与 Node.js 22+ 上可手动运行 `npm run monitor`，返回固定标的的带时间行情与异常候选。美股用 Yahoo Finance 参考报价和常规盘 5 分钟线；小时绝对涨跌 ≥ 2% 或日变动 ≥ 4% 才列候选。收盘后的旧报价不会反复触发。后台提醒由启用的 Codex 任务处理，网页不独立发送通知。

AI 医疗模块可用 `npm run monitor:healthcare` 单独核对已收盘日线。Codex 本机定时任务先从项目目录执行 `pwsh -NoProfile -File scripts/healthcare-quotes.ps1`，再用 `scripts/healthcare-publish.ps1` 更新在线快照，网页不必打开。写入脚本从标准输入读取 `origin`、`secret`（每次由 Sites `get_site` 在内存中取得）、采集得到的 `quotes` 和新的一手公告 `events`（无则空数组）；`-Read` 只读快照。凭据只进私有站点请求头，不落盘。云端行情回退失败时保留带原交易日的旧值。写入后验证回读；日常更新只写 R2，不重新发布。扩大站点访问范围前先重新配置写入授权。

| 路径 | 用途 |
|---|---|
| `dist/index.html` | 行情、回放与风险测算 |
| `dist/engine.js` | 导入、回放和风险计算 |
| `dist/chart.js` | 不依赖第三方运行时的 SVG 图表 |
| `dist/feeds.js` | 指定公开行情源、取数间隔、解析和新鲜度检查 |
| `dist/market-watch.js` | 黄金小时与美股异动规则；AI 看板的固定股票清单 |
| `dist/healthcare.html`、`dist/healthcare-core.js` | AI 医疗观察界面、日线及事件口径 |
| `worker/healthcare-worker.js` | 私有站点日更接口和 R2 快照 |
| `scripts/market-scan.ps1` | 手动或定时采集的只读行情检查 |
| `dist/guide.html` | 联机和本地均可阅读的使用手册 |
| `tests/` | 导入、时序、成交与账户计算的可重复验证 |

`dist/` 直接可作为静态服务器根目录，AI 医疗以带时间的内置备份显示。`npm run build:site` 生成用于 Sites 部署的 Worker 与托管声明；不需要额外依赖。项目基于 [Trader-Archives 固定快照](https://github.com/suoha888/Trader-Archives/tree/e41e1cfeaabba010ef2e438f805c050479699bb5) 和本地研究手册的工作方法；这里不镜像第三方原文或大文件。
