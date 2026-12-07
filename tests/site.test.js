import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../dist/',import.meta.url);
const read = url => readFileSync(url,'utf8');

test('静态入口、手册目录和资源路径在项目子路径部署下闭合',()=>{
  for (const page of ['index.html','guide.html','healthcare.html','gold-macro.html']) {
    const url = new URL(page,root);
    const html = read(url);
    const policy=html.match(/\bconnect-src ([^";]+)/u)?.[1];
    assert.equal(policy,page==='index.html'
      ? 'https://api.gold-api.com https://xaus.com https://data-api.binance.vision https://fapi.binance.com'
      : page==='gold-macro.html' ? "'self' https://fapi.binance.com" : page==='healthcare.html' ? "'self'" : "'none'");
    if(page==='index.html') {
      assert.match(html,/frame-src https:\/\/www\.tradingview-widget\.com"/u);
      assert.match(html,/<option value="gold-perp">/u);
      assert.match(html,/<iframe id="equity-quotes"/u);
    }
    for (const [,key,href] of html.matchAll(/\b(href|src)="([^"]+)"/gu)) {
      if (/^https:\/\//u.test(href)) {
        assert.equal(key,'href','静态页允许外部参考链接，不加载外部脚本或图片。');
        continue;
      }
      assert.ok(!href.startsWith('/'),href);
      const target = new URL(href,url);
      assert.ok(existsSync(target), href);
      if (target.hash) assert.ok(read(target).includes('id="'+target.hash.slice(1)+'"'),href);
    }
  }
});
