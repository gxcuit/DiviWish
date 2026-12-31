import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { access, cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const temporary = await mkdtemp(path.join(tmpdir(), "diviwish-standalone-"));
// Reproduce the runtime image without node_modules.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packaged = path.join(temporary, "app");
await mkdir(path.join(packaged, "scripts"), { recursive: true });
for (const name of ["out", "worker", "migrations", "package.json"]) {
  await cp(path.join(root, name), path.join(packaged, name), { recursive: true, filter: source => !source.includes(`${path.sep}tests`) });
}
for (const name of ["preview.mjs", "local-server.mjs", "local-database.mjs", "d1-database.mjs", "runtime-config.mjs"]) {
  await cp(path.join(root, "scripts", name), path.join(packaged, "scripts", name));
}
const { startLocalServer } = await import(pathToFileURL(path.join(packaged, "scripts/local-server.mjs")).href);
const options = { port: 0, databaseEnv: {}, assets: true,
  source: { searchStocks: async () => [], fetchFx: async () => 0.9,
    fetchQuotes: async () => ({ quotes: new Map(), errors: [] }),
    fetchKline: async () => ({ bars: [], adjustment: "none", quote: null }) },
};
let service;
try {
  service = await startLocalServer(options);
  const request = (route, method = "GET", body, extraHeaders = {}) => {
    const url = `http://127.0.0.1:${service.port}${route}`;
    const headers = { ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: `http://127.0.0.1:${service.port}` }), ...extraHeaders };
    // Fetch may normalize Host. Use real HTTP headers for hostname validation.
    if (extraHeaders.Host) return new Promise((resolve, reject) => {
      const outgoing = httpRequest(url, { method, headers }, incoming => {
        const chunks = [];
        incoming.on("data", chunk => chunks.push(chunk));
        incoming.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: incoming.statusCode })));
        incoming.on("error", reject);
      });
      outgoing.on("error", reject);
      outgoing.setTimeout(10_000, () => outgoing.destroy(new Error("HTTP test timeout")));
      outgoing.end(body === undefined ? undefined : JSON.stringify(body));
    });
    return fetch(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000) });
  };
  await access(path.join(packaged, ".local/standalone/diviwish.sqlite3"));
  const health = await (await request("/api/health")).json();
  assert.equal(health.database, "sqlite"); assert.equal(health.mode, "standalone");
  for (const route of ["/", "/discovery", "/discovery/", "/discovery.html", "/discovery?view=watchlist", "/discovery?view=market", "/discovery?view=income", "/discovery?view=calendar", "/discovery?view=settings"]) {
    const response = await request(route);
    assert.equal(response.status, 200, route);
    assert.equal(new URL(response.url).pathname, "/watchlist", route);
    assert.equal(new URL(response.url).search, new URL(route, response.url).search, route);
  }
  const html = await (await request("/watchlist")).text();
  const nav = html.match(/<nav\b[^>]*>(.*?)<\/nav>/s)?.[1] ?? "";
  assert.match(html, /<h1>自选<\/h1>/);
  assert.equal(nav.match(/自选/g)?.length, 1);
  assert.equal(nav.match(/<button\b/g)?.length, 5);
  assert.doesNotMatch(html, /发现/);
  assert.match(html, /只看星标/);
  assert.match(html, /DiviWish/); assert.doesNotMatch(html, /LinuxDO|退出登录|修改登录密码/);
  for (const route of ["/login", "/register", "/reset-password", "/api/auth/session", "/api/auth/login", "/api/auth/register", "/api/auth/linuxdo/start"]) {
    assert.equal((await request(route)).status, 404, route);
  }
  const initial = await (await request("/api/stocks")).json();
  assert.deepEqual(initial.stocks.map(s => s.code), ["600036", "510880"]);
  assert.ok(initial.sectors.includes("ETF"));
  assert.equal(service.db.sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('users','auth_sessions','user_stocks')").get().n, 0);
  assert.equal((await request("/api/stocks", "GET", undefined, { Host: "evil.example" })).status, 403);
  const payload = { code: "600001", market: "A", name: "单机持久化测试", sector: "银行", price: 10, annual_dividend: 0.5 };
  assert.equal((await request("/api/stocks", "POST", payload, { Origin: "https://evil.example" })).status, 403);
  const added = await request("/api/stocks", "POST", payload);
  assert.equal(added.status, 201, await added.clone().text());
  assert.equal(added.headers.get("Set-Cookie"), null);
  const { id } = await added.json();
  assert.equal((await request(`/api/stocks/${id}`, "PATCH", { watched: true, grid_end: 0.09, grid_sell_start: 0.06, grid_sell_end: 0.04 })).status, 200);
  assert.equal((await request("/api/sectors", "POST", { name: "空板块" })).status, 201);
  await service.close(); service = await startLocalServer(options);
  const stock = await (await request(`/api/stocks/${id}`)).json();
  assert.equal(stock.name, payload.name); assert.equal(stock.watched, true); assert.equal(stock.grid_end, 0.09);
  assert.equal(stock.grid_sell_start, 0.06); assert.equal(stock.grid_sell_end, 0.04);
  assert.deepEqual(stock.sell_yield_grid.map(row => row.yield), [0.06, 0.055, 0.05, 0.045, 0.04]);
  assert.deepEqual(stock.sell_yield_grid.map(row => row.reached), [true, true, true, false, false]);
  assert.ok((await (await request("/api/sectors")).json()).sectors.some(sector => sector.name === "空板块"));
  // Container-style binding and a deliberately configured reverse-proxy origin.
  await service.close(); service = await startLocalServer({ ...options, host: "0.0.0.0", config: { APP_ORIGIN: "https://personal.example" } });
  assert.equal((await request(`/api/stocks/${id}`, "PATCH", { watched: false }, { Host: "personal.example", Origin: "https://personal.example" })).status, 200);
  assert.equal((await request(`/api/stocks/${id}`, "DELETE")).status, 200);
  assert.equal((await request(`/api/stocks/${id}`)).status, 404);
  console.log("Standalone HTTP passed: direct access, removed login routes, static pages, CRUD, sectors, SQLite restart persistence, container binding, configured origin and cross-site rejection. Packaged runtime runs without node_modules; only a temporary database was used.");
} finally {
  if (service) await service.close();
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
