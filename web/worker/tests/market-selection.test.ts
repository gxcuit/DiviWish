import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_MARKET_SELECTION, MARKET_A_OPTIONS, MARKET_B_OPTIONS, resolveMarketSelection } from "../market-indices.ts";
import { MarketService } from "../market.ts";
import type { MarketIndex } from "../market.ts";

function history(code: MarketIndex) {
  const step = { H00922: 1, H20269: 2, H20955: 3, "000510CNY010": 0.5, "932596HKD210": 1.5 }[code];
  return Array.from({ length: 350 }, (_, i) => ({ date: new Date(Date.parse("2025-01-01") + i * 86_400_000).toISOString().slice(0, 10), close: 100 + i * step }));
}

test("allowlists expose three total-return A choices and two B choices; reject price codes, swapped roles and arbitrary input", () => {
  assert.deepEqual(MARKET_A_OPTIONS.map(option => option.code), ["H00922", "H20269", "H20955"]);
  assert.deepEqual(MARKET_B_OPTIONS.map(option => option.code), ["000510CNY010", "932596HKD210"]);
  assert.equal(DEFAULT_MARKET_SELECTION.b.code, "000510CNY010");
  assert.deepEqual(resolveMarketSelection(), DEFAULT_MARKET_SELECTION);
  for (const code of ["000922", "H30269", "930955", "000510CNY010", "932596HKD210", "https://example.test", "", "h00922"]) assert.throws(() => resolveMarketSelection(code), /不支持/);
  for (const code of ["000510", "H00922", "", "H20269", "932596", "932596CNY010", "932584HKD210", "987016", "159220"]) assert.throws(() => resolveMarketSelection(undefined, code), /不支持/);
});

test("each combination gets distinct spread, relative bands and A regression while successful B history is reused", async () => {
  const calls: MarketIndex[] = [];
  const service = new MarketService(async code => { calls.push(code); return history(code); });
  const snapshots = [];
  for (const option of MARKET_A_OPTIONS) snapshots.push(await service.get(false, resolveMarketSelection(option.code)));
  assert.equal(calls.length, 4); assert.equal(calls.filter(code => code === "000510CNY010").length, 1);
  assert.deepEqual(snapshots.map(data => data.selection.a.code), MARKET_A_OPTIONS.map(option => option.code));
  assert.ok(snapshots[0].latest.spread < snapshots[1].latest.spread && snapshots[1].latest.spread < snapshots[2].latest.spread);
  assert.ok(snapshots[0].relative.latest.ratio < snapshots[1].relative.latest.ratio);
  assert.ok(snapshots[0].regression!.annualized_return < snapshots[1].regression!.annualized_return);
  snapshots[0].selection.a.name = "mutated"; snapshots[0].latest.spread = 99;
  const hit = await service.get();
  assert.equal(hit.cached, true); assert.equal(hit.selection.a.name, "中证红利全收益"); assert.notEqual(hit.latest.spread, 99);
  assert.equal(calls.length, 4);
});

test("HK benchmark uses 41 common closes and 242 common ratios, without trimming A's own regression or cache", async () => {
  const a = history("H00922"), b = history("932596HKD210");
  const service = new MarketService(async code => code === "932596HKD210"
    ? b.filter((_, i) => i !== 335 && i !== 349)
    : history(code).filter((_, i) => i !== 320));
  const original = await service.get();
  const hk = await service.get(false, resolveMarketSelection("H00922", "932596HKD210"));
  assert.equal(hk.selection.b.name, "港股通红利低波");
  assert.equal(hk.latest.date, a[348].date);
  assert.equal(hk.latest.start_date, a[306].date);
  const aReturn = a[348].close / a[306].close - 1, bReturn = b[348].close / b[306].close - 1;
  assert.equal(hk.latest.a500_return, bReturn);
  assert.equal(hk.latest.spread, aReturn - bReturn);
  assert.equal(hk.series.length, 347 - 40);
  assert.ok(hk.warning);
  assert.equal(hk.relative.series.length, 347);
  assert.notEqual(hk.relative.latest.middle, null);
  assert.equal(hk.regression!.count, 348);
  assert.equal((await service.get()).latest.date, original.latest.date);
});

test("HK benchmark cannot use 41 closes per exchange if fewer than 41 dates overlap", async () => {
  const service = new MarketService(async code => code === "932596HKD210" ? history(code).slice(1, 42) : history(code).slice(0, 41));
  await assert.rejects(service.get(false, resolveMarketSelection("H00922", "932596HKD210")), /暂未取得/);
});

test("a failed/new combination cannot return another A's cache, and retry cooldowns remain per-combination", async () => {
  let now = Date.parse("2026-11-17T08:30:00Z"), failCode: string | null = null, calls = 0;
  const service = new MarketService(async code => { calls++; if (code === failCode) throw new Error("upstream failed"); return history(code); }, () => now);
  const base = await service.get();
  failCode = "H20269";
  await assert.rejects(service.get(false, resolveMarketSelection("H20269")), /暂未取得/);
  const afterFailure = calls;
  await assert.rejects(service.get(true, resolveMarketSelection("H20269")), /一分钟/); assert.equal(calls, afterFailure);
  assert.equal((await service.get()).selection.a.code, "H00922");
  const third = await service.get(false, resolveMarketSelection("H20955")); assert.equal(third.stale, false);
  now += 31 * 60_000; failCode = "H00922";
  const stale = await service.get(); assert.equal(stale.stale, true); assert.equal(stale.selection.a.code, "H00922"); assert.equal(stale.latest.spread, base.latest.spread);
  assert.equal((await service.get(false, resolveMarketSelection("H20955"))).selection.a.code, "H20955");
  failCode = null; assert.equal((await service.get(false, resolveMarketSelection("H20269"))).selection.a.code, "H20269");
});
