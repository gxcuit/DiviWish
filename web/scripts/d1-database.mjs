import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { HttpError } from "../worker/http.ts";

// https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/
export class D1Database {
  kind = "d1";
  description = "Cloudflare D1（远程）";
  #url;
  #token;

  constructor({ accountId, databaseId, token }) {
    this.#url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
    this.#token = token;
  }

  async #query(body) {
    // Never propagate network errors, raw API messages, SQL or parameters to logs or clients.
    let response, data;
    try {
      response = await fetch(this.#url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${this.#token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      data = await response.json().catch(() => null);
    } catch {
      throw new HttpError(503, "无法连接 Cloudflare D1 或请求超时，请检查网络，确认数据后再重试");
    }
    const results = Array.isArray(data?.result) ? data.result : [];
    if (!response.ok || data?.success !== true || !results.length || results.some(row => row?.success !== true)) {
      const errors = Array.isArray(data?.errors) ? data.errors : [];
      if ([...errors, ...results].some(row => /UNIQUE constraint failed: (stocks|sectors)\./i.test(row?.message ?? row?.error))) {
        throw new HttpError(409, "该股票或板块已存在");
      }
      if (response.status === 429) throw new HttpError(429, "Cloudflare D1 请求过于频繁，请稍后重试");
      throw new HttpError(503, `Cloudflare D1 请求失败（HTTP ${response.status}），请检查账号、数据库 ID、令牌读写权限及数据库结构`);
    }
    if ((body.batch && results.length !== body.batch.length) || results.some(row => !Array.isArray(row.results))) {
      throw new HttpError(503, "Cloudflare D1 返回的查询结果不完整，请确认数据后再重试");
    }
    return results;
  }

  async migrate(directory) {
    // Only claim a new, empty database. Never install standalone tables into another app's D1.
    const { results } = await this.prepare("SELECT lower(name) AS name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'").all();
    const tables = results.map(row => row.name);
    if (tables.includes("users") || tables.includes("user_stocks") || (tables.length && !tables.includes("diviwish_migrations"))) {
      throw new Error("目标 D1 不是单机版专用数据库，请新建空 D1；不会修改账号库或其他应用的数据。");
    }
    const applied = tables.length ? (await this.prepare("SELECT name FROM diviwish_migrations").all()).results.map(row => row.name) : [];
    for (const name of readdirSync(directory).filter(file => file.endsWith(".sql")).sort()) {
      if (applied.includes(name)) continue;
      // D1 executes semicolon-separated SQL as one batch. Keep the schema and version together.
      const sql = readFileSync(path.join(directory, name), "utf8");
      await this.#query({ sql: "CREATE TABLE IF NOT EXISTS diviwish_migrations(name TEXT PRIMARY KEY);\n" +
        `${sql}\nINSERT INTO diviwish_migrations(name) VALUES('${name.replaceAll("'", "''")}');` });
    }
  }

  prepare(sql) { return new D1Statement(this, sql); }
  async read(sql, params) { return (await this.#query({ sql, params }))[0]; }
  async batch(statements) {
    if (!statements.length) return [];
    const queries = statements.map(({ sql, params }) => ({ sql, params }));
    const results = await this.#query(queries.length === 1 ? queries[0] : { batch: queries });
    if (results.some(row => !Number.isInteger(row.meta?.changes) || !Number.isInteger(row.meta?.last_row_id))) {
      throw new HttpError(503, "Cloudflare D1 未返回完整的操作状态，请确认数据后再重试");
    }
    return results;
  }
  close() { /* No persistent session for the REST API. */ }
}

class D1Statement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...values) {
    // The REST API specifies string parameters. Keep SQL NULL distinct from the text "null".
    return new D1Statement(this.db, this.sql, values.map(value => value === null ? null : String(value)));
  }
  async first(column) {
    const row = (await this.all()).results[0] ?? null;
    return column && row ? row[column] : row;
  }
  async all() { return this.db.read(this.sql, this.params); }
  async run() { return (await this.db.batch([this]))[0]; }
}
