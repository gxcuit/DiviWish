import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { startLocalServer } from "./local-server.mjs";
import { openDatabase } from "./runtime-config.mjs";

const env = {
  DIVIDEND_DB_DRIVER: "d1", D1_ACCOUNT_ID: "a".repeat(32),
  D1_DATABASE_ID: "00000000-0000-0000-0000-000000000000", D1_API_TOKEN: "mock-only-never-expose",
};
const requestLocal = globalThis.fetch;

// Intercept all outgoing fetches. Only requestLocal below reaches a socket (the loopback API).
function mockD1(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec("CREATE TABLE _cf_KV(key TEXT PRIMARY KEY, value BLOB)");
  const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${env.D1_ACCOUNT_ID}/d1/database/${env.D1_DATABASE_ID}/query`);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, `Bearer ${env.D1_API_TOKEN}`);
    assert.ok(!options.body.includes(env.D1_API_TOKEN));
    const body = JSON.parse(options.body);
    sqlite.exec("BEGIN");
    try {
      const result = (body.batch ?? [body]).map(({ sql, params }) => {
        // Migration scripts are submitted as multi-statement SQL, without client parameters.
        if (!params) {
          sqlite.exec(sql);
          return { success: true, results: [] };
        }
        assert.ok(params.every(value => typeof value === "string" || value === null));
        const statement = sqlite.prepare(sql);
        const results = statement.all(...params);
        const meta = statement.columns().length ? {} : sqlite.prepare("SELECT changes() AS changes, last_insert_rowid() AS last_row_id").get();
        return { success: true, results, meta };
      });
      sqlite.exec("COMMIT");
      return Response.json({ success: true, result, errors: [] });
    } catch (error) {
      sqlite.exec("ROLLBACK");
      return Response.json({ success: false, errors: [{ message: `${error.message} ${env.D1_API_TOKEN}` }] }, { status: 400 });
    }
  });
  return { sqlite, mock };
}

function temporaryPath(t) {
  const directory = mkdtempSync(path.join(tmpdir(), "diviwish-d1-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "local.sqlite3");
}

test("standalone HTTP on mock D1: migrations, CRUD, atomic batches, refresh/cache, restart and outage", async t => {
  const { sqlite, mock } = mockD1(t);
  const databaseEnv = { ...env, DIVIDEND_DATABASE: temporaryPath(t) };
  let dividends = 0;
  const source = {
    fetchQuotes: async stocks => ({ quotes: new Map(stocks.map(stock => [stock.id, { price: 12, quote_date: "2026-01-05" }])), errors: [] }),
    fetchHistory: async () => ({
      history: [{ date: "2026-01-05", close: 12, yield: 0.05 }], history_source: "fixture",
      history_updated_at: "2026-01-05", percentile_start: "2026-01-05", percentile_end: "2026-01-05",
    }),
    fetchDividends: async () => {
      dividends++;
      return { annual_dividend: 0.5, rolling_dividend: 0.6, annual_year: 2025, confirmed: true, ex_dividend_date: null,
        dividends: [], dividend_source: "fixture", dividend_updated_at: "2026-01-05", dividend_fx_rate: null };
    },
  };
  const options = { port: 0, databaseEnv, source };
  let service = await startLocalServer(options);
  t.after(() => service.close());
  const api = async (route, method = "GET", body, status = 200) => {
    const response = await requestLocal(`http://127.0.0.1:${service.port}/api/${route}`, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const raw = await response.text();
    for (const secret of [env.D1_API_TOKEN, env.D1_ACCOUNT_ID, env.D1_DATABASE_ID]) assert.ok(!raw.includes(secret));
    assert.equal(response.status, status, raw);
    return JSON.parse(raw);
  };
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM diviwish_migrations").get().n, 4);
  assert.deepEqual(await api("health"), { status: "ok", mode: "standalone", database: "d1", count: 2 });
  const initial = await api("stocks");
  assert.equal(initial.meta.database, "d1");
  assert.deepEqual(initial.stocks.map(s => s.code), ["600036", "510880"]);
  const payload = { code: "600001", market: "A", name: "含'引号", sector: "测试" };
  const { id } = await api("stocks", "POST", payload, 201);
  await api("stocks", "POST", payload, 409);
  await api(`stocks/${id}`, "PATCH", { watched: true });
  const sector = (await api("sectors")).sectors.find(item => item.name === payload.sector);
  await api(`sectors/${sector.id}`, "PATCH", { name: "新板块" });
  assert.equal((await api("refresh?phase=quotes", "POST", {})).updated, 3);
  await api(`stocks/${id}/refresh?phase=dividends`, "POST", {});
  assert.equal((await api(`stocks/${id}/refresh?phase=dividends`, "POST", {})).dividends_cached, 1);
  await api(`stocks/${id}/refresh?phase=dividends&dividends=force`, "POST", {});
  assert.equal(dividends, 2);
  await api(`stocks/${id}/history`, "POST", {});
  const { db } = service;
  await assert.rejects(db.batch([db.prepare("INSERT INTO sectors(name) VALUES('回滚')"), db.prepare("INSERT INTO sectors(name) VALUES('新板块')")]), /已存在/);
  assert.equal(await db.prepare("SELECT id FROM sectors WHERE name='回滚'").first(), null);
  await api(`stocks/${initial.stocks[0].id}`, "DELETE");
  await service.close();
  service = await startLocalServer(options);
  const saved = await api("stocks");
  assert.deepEqual(saved.stocks.map(stock => stock.code), ["510880", "600001"]);
  const stock = saved.stocks[1];
  assert.equal(stock.name, payload.name); assert.equal(stock.sector, "新板块");
  assert.equal(stock.watched, true); assert.equal(stock.price, 12); assert.equal(stock.annual_dividend, 0.5);
  assert.equal(saved.meta.quote_date, "2026-01-05");
  assert.equal((await api(`stocks/${id}`)).history[0].close, 12);
  assert.equal((await api(`sectors/${sector.id}`, "DELETE")).moved, 1);
  mock.mock.mockImplementation(async () => { throw new Error(env.D1_API_TOKEN); });
  assert.match((await api("health", "GET", undefined, 503)).error, /Cloudflare D1/);
  assert.equal(existsSync(databaseEnv.DIVIDEND_DATABASE), false);
});

test("invalid driver, credentials, permissions and failed statements never fall back to SQLite or disclose secrets", async t => {
  const { mock } = mockD1(t);
  const settings = { ...env, DIVIDEND_DATABASE: temporaryPath(t) };
  for (const key of ["DIVIDEND_DB_DRIVER", "D1_ACCOUNT_ID", "D1_DATABASE_ID", "D1_API_TOKEN"]) {
    await assert.rejects(openDatabase({ ...settings, [key]: "" }), new RegExp(key));
  }
  await assert.rejects(openDatabase({ ...settings, DIVIDEND_DB_DRIVER: "invalid" }), /DIVIDEND_DB_DRIVER/);
  assert.equal(mock.mock.callCount(), 0);
  for (const failure of [
    async () => { throw new Error(env.D1_API_TOKEN); },
    async () => Response.json({ success: false, errors: [{ message: env.D1_API_TOKEN }] }, { status: 403 }),
    async () => Response.json({ success: true, result: [{ success: false, error: env.D1_API_TOKEN }] }),
    async () => new Response("invalid JSON"),
  ]) {
    mock.mock.mockImplementation(failure);
    await assert.rejects(startLocalServer({ databaseEnv: settings, port: 0 }), error => /Cloudflare D1/.test(error.message) && !error.stack.includes(env.D1_API_TOKEN));
  }
  assert.equal(existsSync(settings.DIVIDEND_DATABASE), false);
  const local = await openDatabase({ DIVIDEND_DATABASE: settings.DIVIDEND_DATABASE });
  assert.equal(local.kind, "sqlite"); local.close();
  assert.ok(existsSync(settings.DIVIDEND_DATABASE));
});

test("refuse an account database or unrelated D1 before writing", async t => {
  const { sqlite, mock } = mockD1(t);
  sqlite.exec("CREATE TABLE users(id TEXT PRIMARY KEY)");
  await assert.rejects(openDatabase(env), /专用数据库/);
  sqlite.exec("ALTER TABLE users RENAME TO unrelated");
  await assert.rejects(openDatabase(env), /专用数据库/);
  assert.equal(mock.mock.callCount(), 2);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='diviwish_migrations'").get().n, 0);
});
