# dos-game

自托管的**网页版 DOS 游戏平台**：浏览器里用 [js-dos](https://js-dos.com)（WebAssembly 版 DOSBox）直接游玩经典 DOS 游戏，带账号密码保护和跨设备云存档。部署在自己的服务器上，2 核小机器即可（游戏模拟全部在浏览器端运行）。

## 内置游戏

| id | 游戏 | 年代 |
|----|------|------|
| `sword` | 仙剑奇侠传 DOS 版 | 1995 |
| `xuanyuan1` | 轩辕剑一 | 1990 |
| `xuanyuan2` | 轩辕剑二 | 1994 |

## 特性

- **纯浏览器游玩**：js-dos v7 全套资源自托管，无外部 CDN 依赖，手机浏览器也能玩（内置虚拟按键）
- **云存档**：存档以 js-dos 文件系统变更层的形式存到服务器，任何设备登录即可续档；每游戏独立存档槽 + 自动保留最近 10 份备份
- **密码保护**：整站在登录墙后（单账号，凭据放服务器环境变量），带防爆破锁定
- **零依赖后端**：`server/index.js` 只用 Node 标准库，服务器上不需要 `npm install`
- **统一扩展标准**：加一个新游戏 = 放文件 + 写一份 conf + 跑一条打包命令

## 快速开始（本地）

```bash
bash scripts/build-bundle.sh   # 打包 games-src/ 下全部游戏
cd server && AUTH_USER=test AUTH_PASS=test123 SESSION_SECRET=dev node index.js
# 打开 http://127.0.0.1:8342
```

或者用 Docker 一条命令跑起来：

```bash
cp deploy/dos-game.env.example .env   # 填好账号密码
docker compose up -d --build
```

## 部署 / 加游戏

- 部署到服务器（nginx + HTTPS + systemd）：见 [deploy/DEPLOY.md](./deploy/DEPLOY.md)
- 架构说明与新增游戏的统一标准（也是给 AI agent 的操作手册）：见 [AGENTS.md](./AGENTS.md)

## 截图

![](./screenshots/i1.JPG)
![](./screenshots/i2.JPG)
![](./screenshots/i3.JPG)

## 版权说明

仓库内游戏文件版权归原发行商（大宇资讯等）所有，仅供个人怀旧研究使用；平台代码部分可自由使用。游戏数据来源与校验值参考 [rwv/chinese-dos-games](https://github.com/rwv/chinese-dos-games)。
