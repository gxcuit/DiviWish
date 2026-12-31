# 单机版架构

所有网站源码、依赖、数据库配置、启动器和文档位于 `web/`。根目录 Excel 流程独立。

```text
浏览器 → Node HTTP 服务（npm start / Docker，3000）
           ├─ Next.js 导出的 out/ 静态页面
           └─ /api/stocks、/api/sectors、/api/refresh
                 → TypeScript 业务处理器 → 本地 SQLite 文件（默认）或远程 Cloudflare D1
                 → 固定的公开行情、分红、汇率、历史数据接口
```

页面直接渲染看板，没有登录、注册、密码重置、验证码、OAuth 或会话接口。数据库只有单人股票、星标、板块及元数据，不包含用户归属或账号表。浏览器只保留界面临时状态，业务数据不依赖 localStorage。

开发模式由 `npm run dev` 同时启动 Next.js（3000）和 Node API（8787），Next.js 将 `/api/*` 代理至 API。构建后由同一个 Node 进程提供静态页面和 API；运行时使用 Node 24 内置 SQLite 或 fetch，无需第三方 npm 数据库包或 Python。

## 模块

| 模块 | 职责 |
| --- | --- |
| `src/app/watchlist/page.tsx` | 自选看板，默认展示全部已保存标的，按 `watched` 筛星标 |
| `src/features/dividends/` | 业务界面、同源 API 调用和类型 |
| `worker/index.ts` | API 路由，沿用历史目录名但由 Node 执行 |
| `worker/portfolio.ts`、`database.ts` | 单人股票、板块及元数据持久化 |
| `worker/calculations.ts`、`render.ts`、`validation.ts` | 计算、展示和输入校验 |
| `worker/refresh.ts` | 全局和单股刷新、并发修改保护 |
| `worker/providers.ts`、`dividends.ts`、`history.ts`、`bollinger.ts` | 公开行情、分红、历史分位、BOLL |
| `scripts/local-server.mjs` | HTTP、静态页面、Host 校验 |
| `scripts/local-database.mjs` | SQLite WAL、事务和自动迁移 |
| `scripts/runtime-config.mjs` | 读取 `DIVIDEND_DB_DRIVER`，选择单机数据库并检查配置 |
| `scripts/d1-database.mjs` | 服务端 D1 REST 查询、绑定参数、批处理与迁移记录 |
| `migrations/0001_initial.sql` | `stocks`、`sectors`、`metadata`；另有迁移记录表 |
| `Dockerfile`、`compose.yaml` | 静态构建、非 root 运行和数据库持久卷 |

## 数据与并发

默认数据库为 `.local/standalone/diviwish.sqlite3`，容器内为 `/data/diviwish.sqlite3`。首次使用提供招商银行与红利ETF两个默认观察标的，不预填行情或分红，不加载原 Excel 快照或账号数据。迁移自动执行且有事务保护；检测到账号数据库时拒绝启动。原 `backend/data/`、`.local/accounts/` 和 `.wrangler/state/` 不参与默认运行。

全局刷新和 `POST /api/stocks/:id/refresh` 共用处理器，查询报价、年度/滚动股息及汇率，保存财年、明细及来源。上游查询有时间和并发限制，单项失败保留旧值。提交时比较原始文档，保留查询期间的手动修改；只有成功写入的股票能推进刷新时间与行情日期。

历史分位通过 `POST /api/stocks/:id/history` 独立更新，使用真实不复权日线，同时保存公告后下一交易日生效的年度与滚动年度股息率，排除当日未完成日线。历史分位、曲线及分位价格跟随用户已保存口径；自定义用当前价格 × 自定义股息率估算每股股息，再除以历史收盘价。看板加载后自动补齐历史，同时处理两支；同日成功快照复用；旧快照会补取包含滚动历史的版本 2，缺失滚动样本时不回退年度口径。证券身份或年度股息变化会清除对应历史；至少需要 60 个有效样本。失败时保留原快照并显示原因。

SQLite 批量操作在本地同步事务中完成；选择 D1 后，Node 将带参数的多条语句作为一次 REST `batch` 请求提交，启动时检查并初始化专用库，不在每次读取时重复写入默认数据。两种模式都不跨库同步；编辑使用原始文档比较避免旧请求覆盖新内容。单机部署运行一个服务实例，不横向扩容。

## 访问和部署

默认仅绑定本机。无鉴权模式下所有可达访问者共用同一份数据。HTTP 服务拒绝未配置的非本机 Host；写入要求 JSON、检查 Origin 和跨站请求来源。可信局域网或反向代理地址通过 `APP_ORIGIN` 显式指定。

Docker 构建上下文采用源码白名单，运行镜像不包含个人数据或秘密。数据库目录挂载到持久卷，容器以 `node` 用户运行。备份与恢复先停止服务。部署命令、环境变量和备份步骤见[安装指南](setup.md)。

ETF历史缓存版本4同时保存年度和滚动序列：年度按各交易日上一完整自然年已除息分红、滚动按此前12个月统计，均按当日份额折算并使用不复权价格。历史分位和对应价格跟随所选口径，自定义为估算回溯。旧版本3滚动缓存自动升级；滚动窗口重叠与空档只做标注，不修改样本金额。

首次使用：默认标的身份由 `worker/starter-portfolio.ts` 提供，均使用空行情与空派息金额，不伪造实时数据。单机版只在没有初始化标记、元数据或股票的全新库中插入；多人版在邮件注册或LinuxDO创建新账号的同一事务内插入，以待完成标记防止重复或部分写入。普通登录、密码重置和账号绑定不补入标的。ETF板块通过用户/本机的一次性标记加入，可自行删除，旧股票与分类归属不变。

本轮单机版74项、多人版103项业务测试及两版lint、类型检查、webpack构建、临时SQLite HTTP检查通过；多人版另通过dry-run和隔离workerd登录回归。浏览器在1280/320像素验证新用户默认列表、ETF分类筛选与所属板块选项、重载持久化以及主动删除后不补回。所有测试均使用独立临时数据库。

公开分红日缓存位于当前所选数据库的 `public_dividend_cache` 表，由 `migrations/0002_public_dividends.sql` 自动新增，不迁移个人数据。刷新先显示价格，再查询当天分红缓存，详见[计算说明](calculations.md#分红按日缓存与刷新顺序)。

## 仓库与运行入口

- 根 `README.md` 与 `web/README.md`：产品功能、更新、用户操作和截图。
- `web/src/`：网页与业务界面；`web/worker/`：当前业务 API；`web/migrations/`：数据库迁移。
- `web/scripts/`：启动、构建与检查；`web/docs/`：安装、架构、分支、数据口径和截图。
- `web/backend/`：保留的 Flask 历史实现和本机数据，不读取或清理其中的数据库、备份和初始快照。
- 根 `scripts/`、`data/`、`run.cmd` / `run.sh`：独立 Excel 跟踪流程，参见[Excel 说明](../../docs/excel-workflow.md)。网站入口为 `web/run.cmd`。

分支选择、下载约定与同步规则见[分支说明](branches.md)，具体运行命令见[安装指南](setup.md)。
