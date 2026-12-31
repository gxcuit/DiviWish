# 安装、配置与运行（本地使用）

本页集中说明安装、配置、部署、备份与检查命令。所有网站命令均从 `web/` 运行。功能介绍见[项目首页](../../README.md)，版本维护约定见[分支说明](branches.md)。

Windows、Linux 和 WSL 统一使用 `npm run build` 构建 webpack 静态页面；也可显式运行 `npm run build:webpack`。`npm run check` 的构建阶段调用相同入口，单机 Docker 也沿用此入口。依赖必须在各自操作系统内用 `npm ci` 安装，详见[跨平台构建说明](build.md)；本机 WSL 的 Node 路径及启动排查见[WSL 记录](local-wsl.md)。

## 一键安装、构建和启动

先安装包含 npm 的 Node.js 24+。网站入口都在 `web/`，不要运行根目录的 Excel 启动器。

- **Windows**：双击 `web/run.cmd`。
- **Linux / WSL**：进入 `web/` 后运行 `./run.sh`（也可用 `sh run.sh`）。
- **两个系统的通用命令**：在 `web/` 运行 `npm run launch`。

首次运行自动用 `npm ci` 安装锁文件对应的依赖、执行统一 webpack 静态构建，然后启动网页与 API。打开终端显示的地址，默认 [http://localhost:3000/watchlist](http://localhost:3000/watchlist)。按 `Ctrl+C` 停止。

以后运行会复用未变化的依赖与静态页面；依赖锁文件或平台改变时重新安装，前端源码、构建配置或环境文件改变时重新构建。端口被占用或当前工作目录已有启动器运行时会说明原因并停止，不终止现有进程。安装或构建失败时不继续启动。

只想完成安装和构建：Windows 双击 `setup.cmd`，Linux 运行 `./setup.sh`，或两边都运行 `npm run setup`。开发热更新使用下方的 `npm run dev`，一键脚本默认启动构建后的单进程预览。强制重建及依赖修复选项见[启动器说明](launcher.md)。

现有 `.env.local`、多人版 `.dev.vars` 和数据库不会被启动器覆盖；首次多人本地运行会沿用服务原有的初始化逻辑创建缺少的账号配置。Windows 与 Linux 继续各自使用原生依赖，推荐使用独立工作副本。

## npm 安装与使用

安装 Node.js 24+（包含 npm），然后从仓库根目录进入网站目录：

```sh
cd web
npm ci
npm run build
npm start
```

打开 [http://localhost:3000/watchlist](http://localhost:3000/watchlist)。`npm start` 由一个 Node 进程同时提供静态页面和单机 API（默认使用 SQLite），默认仅监听本机 `127.0.0.1:3000`。按 `Ctrl+C` 停止，再次运行 `npm start` 会读取原数据库。修改网站源码后重新执行 `npm run build`。

开发时使用：

```sh
npm run dev
```

开发模式同时启动 Next.js（3000）和 Node API（8787），支持页面热更新。开发与构建后运行使用同一单机数据库。Windows / Linux 的一键入口启动构建后的页面；需要开发热更新时显式运行 `npm run dev`。

默认使用 SQLite，首次运行自动创建 `.local/standalone/diviwish.sqlite3`，默认包含招商银行（600036）与红利ETF华泰柏瑞（510880），并提供“未分类”“银行”“ETF”板块；默认标的不预填行情和分红。在“自选”中点击“＋”，输入代码或名称，获取价格与股息并核对后保存。默认显示全部已保存标的，点击星星标记重点关注的标的，再用“只看星标”筛选。取消星标不会删除标的。点击股票可查看详情、调整股息率口径和网格；“我的”可管理数据及刷新行情。关闭或更换浏览器不会丢失已保存数据。

旧书签仍可使用：`/discovery` 转到 `/watchlist`，`/discovery?view=watchlist` 会开启“只看星标”，其他页面的 `view` 参数保持有效。

实时搜索、价格、分红、汇率和历史数据查询需要联网。网络失败时保留已存数据，仍可查看或手动维护；本地数据库不等于离线行情服务。

### 配置（可选）

无需配置即可启动。需要修改时，将 `.env.example` 复制为 `web/.env.local`；npm 启动命令自动加载该文件。实际环境变量优先，修改后重启。

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `DIVIDEND_DB_DRIVER` | `sqlite` | `sqlite` 使用本机文件，`d1` 通过本机 Node 服务访问远程 Cloudflare D1 |
| `D1_ACCOUNT_ID`、`D1_DATABASE_ID`、`D1_API_TOKEN` | 无 | 仅 `d1` 模式必填，见下文 |
| `DIVIDEND_DATABASE` | `.local/standalone/diviwish.sqlite3` | SQLite 文件路径；相对路径从 `web/` 解析 |
| `WEB_PORT` | `3000` | 网页端口，开发和构建后运行均可用 |
| `API_PORT` | `8787` | 开发模式的后端端口；`npm start` 不使用此端口 |
| `HOST` | `127.0.0.1` | `npm start` 的监听地址；开发服务固定仅监听本机 |
| `APP_ORIGIN` | 自动使用本机请求来源 | 指定局域网或反向代理实际访问来源，如 `http://192.168.1.10:3000`，不带路径或末尾斜杠 |

例如换端口时，在 `.env.local` 写入 `WEB_PORT=3100`，再运行 `npm start`，访问 [http://localhost:3100/watchlist](http://localhost:3100/watchlist)。只运行后端可用 `npm run backend`。

### 切换到 Cloudflare D1（可选）

网页和 API 仍在本机运行，无需登录 DiviWish，也不用部署 Workers。仅当你希望把数据存在 Cloudflare 时才需要以下步骤：

1. 在 Cloudflare 控制台创建一个**单机版专用的空 D1 数据库**。记下账号 ID（32 位十六进制）和数据库 ID（UUID，不是数据库名称）。不要填多人版或其他应用的数据库。
2. 创建只限目标账号的 API 令牌，授予 D1 读写权限（D1 Edit / Write）。把下面的示例值换成自己的，写入 `web/.env.local`。如果该文件已有 `DIVIDEND_DB_DRIVER`，修改原行，不要重复添加。原 `DIVIDEND_DATABASE` 可保留，D1 模式不会打开该文件。

```dotenv
DIVIDEND_DB_DRIVER=d1
D1_ACCOUNT_ID=你的账号ID
D1_DATABASE_ID=你的数据库UUID
D1_API_TOKEN=你的API令牌
```

3. 停止原服务，再运行 `npm start`（或重新运行一键启动器、`npm run dev`）。不必为切库手动重建页面。启动时 Node 通过 [D1 REST API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/) 检查目标库，按顺序执行尚未应用的 `migrations/*.sql` 并记录到 `diviwish_migrations`，然后初始化默认标的。已删除的标的不会因重启而补回。也可先执行 `npm run db:migrate:local`：该命令在本机运行，**会写入当前选定的数据库**，选择 D1 时写入远程库。
4. 查看“我的”或访问 `/api/health` 确认当前数据库（`database` 为 `d1` 或 `sqlite`）。要切回原库，将 `DIVIDEND_DB_DRIVER` 改为 `sqlite` 或删去该行，确认 `DIVIDEND_DATABASE` 路径后重启。切换后请刷新已打开的网页，避免用旧列表编辑新库。

**数据边界：** 两个库各自保存股票、自选、板块、历史、元数据和分红缓存，不会自动复制、合并或同步。切到新库看到默认列表属正常现象。D1 模式下读写都需要联网，受 Cloudflare 配额和费用限制；SQLite 备份不包含 D1 数据，请在 Cloudflare 单独备份。驱动名错误、D1 配置不全、连接或权限检查失败时启动会报错；运行中断连会提示失败，不会退回本机文件。写入超时后先重新加载核对结果。

**令牌保护：** `.env.local` 已被 Git 忽略。不要把真实值写入 `.env.example`、前端代码、`NEXT_PUBLIC_*`、启动参数或日志。保留默认本机监听；能访问单机 API 的人都能读写选定的数据库。若设置过系统环境变量，请检查它们是否覆盖了文件中的配置。

## Docker Compose 部署

安装 Docker Engine / Docker Desktop 及 Compose，然后在 `web/` 运行：

```sh
docker compose up -d --build
```

打开 [http://localhost:3000/watchlist](http://localhost:3000/watchlist)。Compose 默认只将端口发布到宿主机回环地址，并将 `/data` 挂载到命名卷 `diviwish-data`（实际卷名带 Compose 项目前缀）。容器内数据库为 `/data/diviwish.sqlite3`；重启、重建镜像和重新创建容器会保留数据。

```sh
docker compose logs -f          # 查看日志，Ctrl+C 退出日志
docker compose stop             # 停止
docker compose start            # 再次启动
docker compose down             # 删除容器，保留数据库卷
```

更新源码后执行 `docker compose up -d --build`。不要添加 `down -v`，该选项会删除数据库卷。修改宿主机端口时，将 `compose.yaml` 中的映射改为 `127.0.0.1:3100:3000` 即可，容器内端口仍为 3000。

## 直接使用 Dockerfile

不使用 Compose 时，也可在 `web/` 执行：

```sh
docker build -t diviwish:standalone .
docker run -d --name diviwish --restart unless-stopped -p 127.0.0.1:3000:3000 -v diviwish-data:/data diviwish:standalone
```

查看日志：`docker logs -f diviwish`；停止/启动：`docker stop diviwish` / `docker start diviwish`。更新时重新构建镜像，停止并删除旧容器，然后用上面同一条 `docker run` 命令重新创建，沿用同一个数据卷。Compose 和直接运行 Docker 二选一，不要让两个进程同时使用同一个数据库。

Dockerfile 使用多阶段构建，运行镜像只包含 Node、静态页面和 API 源码，不需要 npm 运行时依赖。应用以非 root 的 `node` 用户运行，提供 `/api/health` 健康检查。`.dockerignore` 使用白名单，个人数据库、快照、工作簿、密钥和 `.env.local` 均不会发送到镜像构建上下文。

容器不读取宿主机的 `.env.local`；在 Compose 的 `environment` 中设置变量，或在 `docker run` 中使用 `-e`。选择 D1 时可将以上四个变量单独写入容器外的私有环境文件，用 Compose 的 `env_file` 或 `docker run --env-file` 在运行时传入，修改后重建容器。不要直接传入含 `HOST=127.0.0.1` 的本机配置，否则宿主机无法访问容器。SQLite 如果改为其他路径，也要挂载对应目录。使用宿主目录绑定挂载时，目录必须允许容器的 UID/GID 1000 写入；默认命名卷无需手工处理权限。

## 数据备份与恢复

先停止应用再复制 SQLite 文件，避免漏掉尚在 WAL 中的写入。

- npm：停止应用，复制 `.local/standalone/diviwish.sqlite3`（或 `DIVIDEND_DATABASE` 指定的文件）到备份目录。恢复时，在应用停止期间将备份复制回同一路径，再启动。
- Compose：在 `web/` 执行下面的命令，将备份保存在宿主机：

```sh
docker compose stop
docker compose cp diviwish:/data/diviwish.sqlite3 ./diviwish-backup.sqlite3
docker compose start
```

恢复前确认当前数据也已另存备份，然后：

```sh
docker compose stop
docker compose cp ./diviwish-backup.sqlite3 diviwish:/data/diviwish.sqlite3
docker compose run --rm --no-deps --user root --entrypoint chown diviwish node:node /data/diviwish.sqlite3
docker compose start
```

恢复命令中的 `chown` 让复制回来的数据库归应用用户所有，避免恢复后无法写入。

直接运行 Docker 时对应使用 `docker stop diviwish`、`docker cp diviwish:/data/diviwish.sqlite3 ./diviwish-backup.sqlite3`、`docker start diviwish`。数据文件及 SQLite 的 `-wal` / `-shm` 文件应保存在同一个持久化目录；不要在应用运行时单独替换数据库。

原 `backend/data/` 中的 SQLite、备份和初始快照，以及 `.local/accounts/`、`.wrangler/state/` 均保留。单机启动器不会自动读取、转换或覆盖它们。账号版数据库不能直接作为单机库；误将 `DIVIDEND_DATABASE` 指向含账号表的文件时，启动会拒绝修改。此分支不提供账号数据自动合并或迁移。

## 访问范围

单机版没有访问账号或密码，能够访问服务的人可以修改全部数据。默认 npm 和 Docker 配置仅供本机使用。

如需在可信局域网从自己的其他设备访问：npm 设置 `HOST=0.0.0.0`，同时设置 `APP_ORIGIN=http://宿主机局域网IP:3000`；Docker 则将端口映射改为 `3000:3000`，并通过容器环境变量设置同一 `APP_ORIGIN`。使用反向代理时，配置 `APP_ORIGIN` 为完整访问来源并保留原始 Host。不要将无鉴权服务直接暴露到公网。

## 检查与目录

```sh
npm run check
```

包括 lint、前后端类型检查、业务回归、静态页面构建、真实 HTTP/SQLite 持久化测试和 D1 REST 模拟测试（不连接 Cloudflare）。测试只使用内存或临时目录，不写入个人数据库。Docker 构建需另外执行 `docker compose build`。

| 位置 | 用途 |
| --- | --- |
| `src/features/dividends/` | 股息看板、股票管理、自选、板块、网格及日历 |
| `worker/` | Node 执行的 TypeScript API、计算和公开行情查询；沿用历史目录名 |
| `scripts/local-server.mjs` | 同源静态页面与 API 服务 |
| `scripts/local-database.mjs` | Node 内置 SQLite、迁移、事务和预编译 SQL |
| `scripts/d1-database.mjs` | 服务端 D1 REST 适配、批量写入及建表 |
| `migrations/0001_initial.sql` | 单人股票、板块和元数据表 |
| `.local/standalone/` | 默认单机持久化目录，不提交 Git |
| `Dockerfile`、`compose.yaml` | Docker 构建与持久化运行配置 |
| `backend/` | 保留的 Flask 历史实现和原个人数据，不用于默认启动 |

更多说明：[单机架构](architecture.md)、[股息计算](calculations.md)、[分支约定](branches.md)。命令背景可参考 [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/)、[Node SQLite](https://nodejs.org/api/sqlite.html) 和 [Dockerfile](https://docs.docker.com/reference/dockerfile/) 官方文档。

### 年内涨跌与股息支付率（2026-11-01）

个股详情增加年度股息支付率及财年、币种与每股估算口径说明。刷新行情与股息会自动补齐上年末交易日价格基准，修复新增股票年内涨跌一直显示“—”的问题；基准日期与复权方式随数值显示。缺失数据及非正收益会给出原因，详见 [计算口径](calculations.md#年内涨跌与股息支付率)。

新用户默认观察招商银行（600036）与红利ETF华泰柏瑞（510880），分类包含“ETF”。仅新账号创建或全新单机库首次初始化时添加；已有列表不补入默认标的，用户删除后不重建。默认记录不预填行情或派息金额，可点击刷新获取。
