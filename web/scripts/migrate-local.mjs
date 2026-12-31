import { openDatabase } from "./runtime-config.mjs";

const db = await openDatabase();
db.close();
console.log(`单机版数据库已初始化：${db.description}`);
