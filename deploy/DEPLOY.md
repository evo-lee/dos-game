# 部署指南

目标：`https://你的域名` 打开 → 登录 → 浏览器里玩 DOS 游戏，存档自动同步到服务器，任何设备登录都能续档。

架构：浏览器端 js-dos（WASM 版 DOSBox）跑游戏，服务器只有一个零依赖的 Node 进程（登录 + 存档 API + 静态文件），前面是你已有的 nginx 做 HTTPS 反代。2 核小机器毫无压力（Node 进程常驻内存 < 100MB，CPU 接近 0）。

## 一、本地打包（你的电脑上）

```bash
# 打包 games-src/ 下全部游戏，生成 web/game/<id>.jsdos
bash scripts/build-bundle.sh

# 上传需要的三个目录到服务器（路径可自选，下文以 /opt/dos-game 为例）
rsync -avz web server deploy 你的用户@服务器:/opt/dos-game/
```

## 二、服务器初始化（只做一次）

```bash
# 1. 安装 Node（>= 18，发行版自带的就行）
#    Debian/Ubuntu: apt install nodejs    CentOS/Rocky: dnf install nodejs
node --version

# 2. 创建低权限运行用户和存档目录
sudo useradd -r -s /usr/sbin/nologin dosgame
sudo mkdir -p /opt/dos-game/server/data
sudo chown -R dosgame:dosgame /opt/dos-game

# 3. 配置账号密码
sudo cp /opt/dos-game/deploy/dos-game.env.example /etc/dos-game.env
sudo vim /etc/dos-game.env        # 填 AUTH_USER / AUTH_PASS / SESSION_SECRET
sudo chmod 600 /etc/dos-game.env  # SESSION_SECRET 用 openssl rand -hex 32 生成

# 4. 装 systemd 服务并启动
sudo cp /opt/dos-game/deploy/dos-game.service /etc/systemd/system/
#    如果部署路径不是 /opt/dos-game 或 node 不在 /usr/bin，编辑 service 文件对应两行
sudo systemctl daemon-reload
sudo systemctl enable --now dos-game
systemctl status dos-game         # 应显示 listening on http://127.0.0.1:8342

# 5. 接入 nginx
sudo cp /opt/dos-game/deploy/nginx.conf.example /etc/nginx/conf.d/dos-game.conf
sudo vim /etc/nginx/conf.d/dos-game.conf   # 改 server_name 和证书路径
sudo nginx -t && sudo systemctl reload nginx
```

域名 A 记录指到服务器 IP 后，浏览器打开 `https://你的域名` 即可。

## 可选：Docker 方式部署

不想装 Node/systemd 的话，也可以用 Docker（服务器需已装 Docker + compose 插件）：

```bash
# 服务器上（或本地构建好推镜像仓库均可）
git clone <本仓库> /opt/dos-game && cd /opt/dos-game
cp deploy/dos-game.env.example .env
vim .env                     # 填 AUTH_USER / AUTH_PASS / SESSION_SECRET
docker compose up -d --build # 构建时自动打包全部游戏 bundle
```

- 监听 `127.0.0.1:8342`，nginx 反代配置与 systemd 方式完全相同；想不经反代直接访问，把 compose 里改成 `"8342:8342"`
- 所有云存档在命名卷 `dos-game-data` 里，`docker compose down` 不会丢档；备份存档 = 备份该卷
- 更新：`git pull && docker compose up -d --build`
- 注意：Docker 方式与 systemd 方式二选一即可；小内存机器两种方式的运行时开销几乎一样（游戏模拟都在浏览器端）

## 三、日常更新

改了前端/后端代码或重打了 bundle 后：

```bash
rsync -avz web server 你的用户@服务器:/opt/dos-game/
ssh 你的用户@服务器 sudo systemctl restart dos-game
```

## 新增游戏（统一标准）

1. 把游戏的 DOS 文件放到 `games-src/<id>/`（目录内容会成为 DOSBox 的 C 盘根）
2. 写 `scripts/conf/<id>.conf`（复制 `scripts/conf/sword.conf` 改 `[autoexec]` 的启动命令和 `[cpu] cycles`）
3. `bash scripts/build-bundle.sh <id>` 生成 `web/game/<id>.jsdos`
4. 在 `web/game/games.json` 加显示名称：`"<id>": { "title": "游戏名", "subtitle": "一句副标题" }`
5. `rsync -avz web 你的用户@服务器:/opt/dos-game/` —— 无需重启服务，刷新首页即出现新游戏

每个游戏有独立的云存档槽和备份，互不影响。

## 存档说明

- 每个游戏一份云存档：`/opt/dos-game/server/data/saves/<id>.jsdos`，每次上传前旧档自动备份到 `data/backups/<id>-<时间戳>.jsdos`（每游戏保留最近 10 份，坏档可回滚：把某份备份复制回 `saves/<id>.jsdos` 再重启页面）。
- 同步时机：每 60 秒自动、点「保存到云端」按钮、js-dos 界面的存档按钮、切走/关闭页面时尽力同步。
- **重要习惯：游戏内存档后，点一下「保存到云端」再关页面**，看到「已同步到云端 HH:MM:SS」即稳。
- 换设备/换浏览器：登录后进入游戏页面自动拉取云存档，游戏内选「读取进度」即可。

## 排查

```bash
journalctl -u dos-game -f          # 看后端日志
curl -i http://127.0.0.1:8342/login.html   # 服务器本机验证 Node 服务
```

- 打开页面一直黑屏：浏览器 F12 看 Console，常见是 `wasm` 加载失败（确认 `web/vendor/jsdos/wdosbox.wasm` 已上传）。
- 密码连错 5 次会锁 10 分钟。
- 忘记密码：改 `/etc/dos-game.env` 后 `systemctl restart dos-game`。
