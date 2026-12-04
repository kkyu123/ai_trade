# AI Trade · 交易研究台

把交易员工作台的行情观察、固定规则复盘和风险测算做成一个浏览器应用。

[在线交易研究台](https://kkyu-ai-trade.courageousflair7.chatgpt.site/) · [在线使用手册](https://kkyu-ai-trade.courageousflair7.chatgpt.site/guide.html)（使用创建站点的 ChatGPT 账号访问）。

- **行情总览**：K 线、可选显示范围、单根 OHLC、来源和覆盖范围；全量 CSV 导出。
- **策略回放**：突破基线、完整周线过滤（仅日线）、同期持有、空仓；可调时间窗、成本和成交延迟，导出模拟成交。
- **风险测算**：线性标的多空情景、费用、名义上限、数量步长、净 R 和跳空压力。
- **详细手册**：[dist/guide.html](dist/guide.html)，启动后也可从顶部「使用手册」打开。

内置价格是合成样本。真实历史行情请导入你有权使用的本地 CSV / TSV / JSON，也支持 Trader-Archives 的多标的 K 线格式。文件在当前标签页计算，不同步、不联网下单，网站不托管用户导入的数据或账户凭据。

## 本地启动

```sh
npm start
```

需要 Node.js 22+，无需 `npm install`。用浏览器打开本机 `http://127.0.0.1:4173/`。另开终端验证：

```sh
npm test
```

| 路径 | 用途 |
|---|---|
| `dist/index.html` | 行情、回放与风险测算 |
| `dist/engine.js` | 导入、回放和风险计算 |
| `dist/chart.js` | 不依赖第三方运行时的 SVG 图表 |
| `dist/guide.html` | 联机和本地均可阅读的使用手册 |
| `tests/` | 导入、时序、成交与账户计算的可重复验证 |

`dist/` 直接可作为静态服务器根目录。项目基于 [Trader-Archives 固定快照](https://github.com/suoha888/Trader-Archives/tree/e41e1cfeaabba010ef2e438f805c050479699bb5) 和本地研究手册的工作方法；这里不镜像第三方原文或大文件。
