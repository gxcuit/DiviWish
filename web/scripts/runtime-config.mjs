import path from "node:path";
import { fileURLToPath } from "node:url";
import { initialize } from "../worker/database.ts";
import { D1Database } from "./d1-database.mjs";
import { LocalDatabase } from "./local-database.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrations = path.join(root, "migrations");

export function databasePath(env = process.env) {
  return path.resolve(root, env.DIVIDEND_DATABASE || ".local/standalone/diviwish.sqlite3");
}

export async function openDatabase(env = process.env, filename) {
  const driver = (env.DIVIDEND_DB_DRIVER ?? "sqlite").trim().toLowerCase();
  if (driver === "sqlite") return new LocalDatabase(filename || databasePath(env), migrations);
  if (driver !== "d1") throw new Error("DIVIDEND_DB_DRIVER 只支持 sqlite 或 d1，请检查 web/.env.local 和环境变量。");

  const accountId = env.D1_ACCOUNT_ID?.trim(), databaseId = env.D1_DATABASE_ID?.trim(), token = env.D1_API_TOKEN?.trim();
  if (!accountId || !/^[a-f0-9]{32}$/i.test(accountId)) throw new Error("D1_ACCOUNT_ID 必须为 32 位十六进制 Cloudflare 账号 ID。");
  if (!databaseId || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(databaseId)) throw new Error("D1_DATABASE_ID 必须为 Cloudflare D1 数据库的 UUID。");
  if (!token || !/^[!-~]+$/.test(token)) throw new Error("请设置有效的 D1_API_TOKEN（需要 D1 读写权限）。");

  const db = new D1Database({ accountId, databaseId, token });
  await db.migrate(migrations);
  // Verify read and write access before listening, not on every remote request.
  await initialize(db);
  return db;
}
