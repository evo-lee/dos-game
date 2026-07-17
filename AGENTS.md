# AGENTS.md — dos-game: Self-hosted Web DOS Gaming Platform

Operating manual for AI agents and developers. After reading this file you can: run locally, deploy to a server, add new games, and manage the account. (给 AI agent / 开发者的操作手册：本地运行、部署、加游戏、账号管理。)

## What this repository is (仓库是什么)

A **self-hosted web platform for DOS games**: games run entirely in the browser via js-dos (WebAssembly DOSBox); a zero-dependency Node process on the server handles login auth, per-game cloud saves, and static file hosting. Log in from any device's browser and continue from your cloud save. (自托管网页 DOS 游戏平台：浏览器端 js-dos 跑游戏，服务器上零依赖 Node 进程负责登录、按游戏云存档、静态托管，任意设备续档。)

Built-in games (内置游戏), id → name:

| id          | Game                            | Year | Startup          |
| ----------- | ------------------------------- | ---- | ---------------- |
| `sword`     | 仙剑奇侠传 Legend of Sword and Fairy | 1995 | `PAL!.EXE`       |
| `xuanyuan1` | 轩辕剑一 Xuan-Yuan Sword 1          | 1990 | `ASMDRV` + `RPG` |
| `xuanyuan2` | 轩辕剑二 Xuan-Yuan Sword 2          | 1994 | `SWD2.EXE`       |

Key facts (关键事实):

- Game emulation runs 100% client-side; server CPU is near zero, Node RSS < 100MB. A 2-vCPU box is plenty. (模拟全在浏览器端，2 核小机器足够。)
- Backend `server/index.js` has **zero npm dependencies** — no `npm install` on the server, Node >= 18 is all you need. (后端零依赖，服务器无需 npm install。)
- js-dos v7.5.0 runtime is fully vendored in `web/vendor/jsdos/` — no external CDN. (js-dos 已 vendor，无外部 CDN 依赖。)
- The entire site except the login page sits behind the login wall. (除登录页外整站都在登录墙后。)

## Directory layout (目录结构)

```
games-src/<id>/         DOS files per game; dir content = DOSBox C: root (各游戏源文件)
web/                    Frontend static root, served by the backend (前端静态目录)
  index.html            Game library home: lists games + cloud-save time (游戏库首页)
  play.html + app.js    Game page: boots js-dos, syncs cloud saves (游戏页 + 存档同步)
  login.html + login.js Login page — the only page that skips auth (登录页，唯一免登录)
  vendor/jsdos/         js-dos v7 runtime (js-dos.js/css, wdosbox.js/.wasm)
  game/<id>.jsdos       Game bundles, build artifacts, gitignored (构建产物)
  game/games.json       Display names per game, committed to git (游戏显示名清单)
server/index.js         Zero-dep backend: auth + /api/games + /api/save/<id> + static (零依赖后端)
scripts/build-bundle.sh Bundler: games-src/<id>/ → web/game/<id>.jsdos (打包脚本)
scripts/conf/<id>.conf  Per-game DOSBox config incl. [autoexec] startup (每游戏 dosbox 配置)
deploy/                 DEPLOY.md, dos-game.service, nginx.conf.example, dos-game.env.example
```

## Account system & credentials (账号体系与账密设定)

**Single-account design** — this is a personal platform; exactly one username/password pair guards the whole site. There is no user database and no registration. (单账号设计：整站一对账密，无数据库、无注册。)

- Credentials come from **environment variables** read by `server/index.js` at startup:
  - `AUTH_USER` — login username (登录用户名)
  - `AUTH_PASS` — login password, compared with constant-time hash comparison (登录密码，恒定时间比较)
  - `SESSION_SECRET` — long random string that signs session cookies; generate with `openssl rand -hex 32` (会话签名密钥，用 openssl 生成随机串)
- **Where to set them** (在哪里设):
  - Local dev (本地开发): inline env vars, see "Run locally" below.
  - Production (生产): `/etc/dos-game.env`, template at `deploy/dos-game.env.example`; `chmod 600` it. The systemd unit loads it via `EnvironmentFile=`.
- **Session mechanism** (会话机制): successful `POST /api/login` sets an HMAC-signed `dosgame_session` cookie (httpOnly, SameSite=Lax, Secure behind HTTPS, 30-day expiry). No server-side session store; restarting the server does NOT invalidate sessions.
- **Change password** (改密码): edit `/etc/dos-game.env`, then `systemctl restart dos-game`. Existing session cookies stay valid until expiry — to force-logout every device, also change `SESSION_SECRET`. (想踢掉所有已登录设备，连 SESSION\_SECRET 一起换。)
- **Brute-force guard** (防爆破): 5 consecutive failures lock login globally for 10 minutes (single-user design; returns HTTP 429).
- Auth matrix (鉴权矩阵): `/login.html`, `/login.js`, `POST /api/login` are public; everything else — pages, bundles, `/api/games`, `/api/save/*` — requires the session cookie. Unauthenticated page requests 302 to `/login.html`; API requests get 401.

## Run locally (本地运行)

```bash
bash scripts/build-bundle.sh          # bundle every game under games-src/ (打包全部游戏)
cd server && AUTH_USER=test AUTH_PASS=test123 SESSION_SECRET=dev node index.js
# open http://127.0.0.1:8342 → login → library → play
```

## Deploy to a server (部署；details in deploy/DEPLOY.md)

Prerequisites: Linux, nginx, a domain with SSL certs. (前提：Linux + nginx + 域名证书。) Summary:

1. Build locally, then `rsync -avz web server deploy user@server:/opt/dos-game/`
2. On the server: `useradd -r dosgame`; create `/etc/dos-game.env` from the example (fill `AUTH_USER` / `AUTH_PASS` / `SESSION_SECRET`, `chmod 600`)
3. `cp deploy/dos-game.service /etc/systemd/system/ && systemctl enable --now dos-game` (listens on 127.0.0.1:8342)
4. nginx: reverse proxy + HTTPS per `deploy/nginx.conf.example`, then `nginx -t && systemctl reload nginx`

Routine updates = re-rsync + `systemctl restart dos-game`; frontend/bundle-only changes need no restart. (日常更新重新 rsync 即可，仅前端改动不用重启。)

## Run with Docker (Docker 打包运行)

Alternative to the systemd path — pick one, not both. (与 systemd 方式二选一。)

```bash
cp deploy/dos-game.env.example .env   # fill AUTH_USER / AUTH_PASS / SESSION_SECRET (填账密)
docker compose up -d --build          # image build runs build-bundle.sh for every game
```

- `Dockerfile` is two-stage: builder (`node:20-alpine` + bash/zip) bundles all games from `games-src/`; the runtime stage contains only `server/` + `web/` and runs as the non-root `node` user with a `/login.html` healthcheck. (两阶段构建：打包游戏 → 轻量运行镜像，非 root 运行，带健康检查。)
- Container env presets: `HOST=0.0.0.0`, `PORT=8342`, `DATA_DIR=/data`. Credentials are injected by compose from `.env` (gitignored). (容器内预设 HOST/PORT/DATA_DIR，账密由 compose 从 .env 注入。)
- Saves live in the named volume `dos-game-data` mounted at `/data` — `docker compose down` keeps them; back up saves = back up that volume. (存档在命名卷里，down 不丢档。)
- Port binding defaults to `127.0.0.1:8342` for reverse-proxy setups; change to `"8342:8342"` in `docker-compose.yml` for direct exposure. (默认只绑本机给反代用，直连需改端口映射。)
- Update flow (更新): `git pull && docker compose up -d --build`.
- Build context excludes legacy Windows-play files, `server/data`, and prebuilt bundles via `.dockerignore`. (构建上下文已排除无关文件。)

## Add a new DOS game — the standard procedure (新增游戏的统一标准)

Example: adding `doom`. (以加 doom 为例)

1. Put the game's DOS files into `games-src/doom/` — the directory content becomes the DOSBox `C:` root. (游戏文件放入 games-src/doom/)
2. Copy `scripts/conf/sword.conf` to `scripts/conf/doom.conf` and change two things (复制 conf 改两处):
   - `[autoexec]`: after `mount c .` / `c:`, put the game's startup command(s), e.g. `DOOM.EXE`
   - `[cpu] cycles`: match the game's era — early 90s ≈ 3000, DOOM-class ≈ 26000, or `cycles=auto`
3. `bash scripts/build-bundle.sh doom` → produces `web/game/doom.jsdos`
4. Add a display name to `web/game/games.json`: `"doom": { "title": "毁灭战士", "subtitle": "..." }`
5. Verify locally, then rsync `web/` to the server — the new game appears on the home page without a backend restart. (本地验证后 rsync，首页即出现，无需重启。)

Game id rule (id 规则): `^[a-z0-9][a-z0-9_-]*$`. Every game automatically gets its own cloud-save slot `/api/save/<id>` and backups.

## Cloud-save mechanism — must be preserved when editing the frontend (云存档机制，改前端必须保持)

- A save = the zip of js-dos filesystem "changes layer" (`ci.persist()` return value), containing every file the game wrote. (存档 = 文件系统变更层 zip。)
- On boot, `GET /api/save/<id>` is passed as the changes bundle to `instance.run(bundleUrl, changesUrl)`. **The server is the single source of truth** — IndexedDB is deliberately bypassed for cross-device consistency. (服务器是唯一存档源，不用 IndexedDB。)
- Upload triggers (上传时机): every 60s (only if content SHA-256 changed); the「保存到云端」button; the js-dos UI save button (hijacked via `instance.layers.setOnSave`); page hide/close (best-effort keepalive).
- Server keeps the last 10 timestamped backups per game in `server/data/backups/<id>-<ts>.jsdos`, written before each overwrite. Restore = copy a backup over `saves/<id>.jsdos`. (每游戏 10 份备份，可回滚。)

## Testing & verification (测试与验证；run after every change)

```bash
node --check server/index.js          # backend syntax check
bash scripts/build-bundle.sh          # all bundles must build
```

Then start the local server (see "Run locally") and verify, with curl or a browser (启动本地服务后逐项验证):

1. Unauthenticated: `/` and `/game/sword.jsdos` → 302 to login; `/api/save/sword` and `/api/games` → 401. (未登录全部被拦。)
2. Wrong password → 401; 5 consecutive failures → 429 lockout. (错密码与锁定。)
3. After login: `/api/games` lists all games; each game page reaches its title screen. (登录后游戏列表齐全、能进画面。)
4. Save in-game → click「保存到云端」→ `server/data/saves/<id>.jsdos` updates; PUT/GET round-trips byte-identical. (存档链路。)
5. Log in from an incognito window → in-game load shows the progress. (跨端读档。)

curl example for the API-level checks (API 级验证示例):

```bash
curl -c /tmp/cj -X POST -H 'Content-Type: application/json' \
  -d '{"username":"test","password":"test123"}' http://127.0.0.1:8342/api/login
curl -b /tmp/cj http://127.0.0.1:8342/api/games
```

## js-dos v7.5.0 API notes (measured behavior; type defs are incomplete)

- `Dos(el, opts).run(bundleUrl, changesUrl?, persistKey?)` → `Promise<CommandInterface>`; when `changesUrl` is given, the changes layer loads from that URL and IndexedDB is skipped
- `ci.persist()` → `Promise<Uint8Array>` (changes-layer zip)
- `emulators.pathPrefix` must point to the directory holding wdosbox.js/.wasm (here `/vendor/jsdos/`)
- Bundle format: zip whose root is the C: content plus `.jsdos/dosbox.conf`

## Known pitfalls (已知坑)

- Game data provenance (数据来源): `sword` from the original repo handoing/Legend-of-Sword-and-Fairy; `xuanyuan1`/`xuanyuan2` from rwv/chinese-dos-games data mirror `https://dos-bin.zczc.cz/<identifier>.zip`, sha256-verified against its games.json.
- `.wasm` must be served with MIME `application/wasm` (handled in server/index.js) — mind this if you swap the static host. (换静态托管注意 wasm MIME。)
- `server/data/` is the only stateful directory; carry it over when migrating servers to keep all saves. (迁移服务器只需带走 server/data。)
- Legacy Windows-local play (`dosbox.exe` + `jianti.conf`/`fanti.conf` + `dos_*.bat`) still works and mounts `games-src\sword`; it is unrelated to the web platform. (仓库里保留的 Windows 本地玩法与网页平台无关。)

