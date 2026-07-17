#!/usr/bin/env node
/**
 * 仙剑网页版后端：登录鉴权 + 云存档 API + 静态文件托管
 * 零依赖，仅用 Node 标准库。配置全部来自环境变量：
 *   PORT           监听端口（默认 8342）
 *   HOST           监听地址（默认 127.0.0.1，仅供 nginx 反代）
 *   AUTH_USER      登录用户名（必填）
 *   AUTH_PASS      登录密码（必填）
 *   SESSION_SECRET 会话签名密钥（必填，随机长字符串）
 *   DATA_DIR       存档目录（默认 server/data）
 */
"use strict";

const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const PORT = Number(process.env.PORT || 8342);
const HOST = process.env.HOST || "127.0.0.1";
const AUTH_USER = process.env.AUTH_USER;
const AUTH_PASS = process.env.AUTH_PASS;
const SESSION_SECRET = process.env.SESSION_SECRET;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const WEB_ROOT = path.join(__dirname, "..", "web");

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 天
const COOKIE_NAME = "dosgame_session";
const GAME_DIR = path.join(WEB_ROOT, "game");
const SAVES_DIR = path.join(DATA_DIR, "saves");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const GAME_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_SAVE_BYTES = 20 * 1024 * 1024;
const MAX_BACKUPS = 10;
const MAX_LOGIN_FAILURES = 5;
const LOCKOUT_MS = 10 * 60 * 1000;

if (!AUTH_USER || !AUTH_PASS || !SESSION_SECRET) {
    console.error("缺少必要环境变量：AUTH_USER / AUTH_PASS / SESSION_SECRET");
    process.exit(1);
}

fs.mkdirSync(BACKUP_DIR, { recursive: true });
fs.mkdirSync(SAVES_DIR, { recursive: true });

// 兼容早期单游戏版本的存档布局（data/save.jsdos → data/saves/sword.jsdos）
(function migrateLegacySave() {
    const legacy = path.join(DATA_DIR, "save.jsdos");
    const target = path.join(SAVES_DIR, "sword.jsdos");
    if (fs.existsSync(legacy) && !fs.existsSync(target)) fs.renameSync(legacy, target);
    for (const f of fs.readdirSync(BACKUP_DIR)) {
        if (/^save-\d+\.jsdos$/.test(f)) {
            fs.renameSync(path.join(BACKUP_DIR, f), path.join(BACKUP_DIR, f.replace(/^save-/, "sword-")));
        }
    }
})();

// ---------- 会话 ----------

function hmac(payload) {
    return crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
}

function issueToken() {
    const exp = String(Date.now() + SESSION_TTL_MS);
    return exp + "." + hmac(exp);
}

function safeEqual(a, b) {
    const ha = crypto.createHash("sha256").update(String(a)).digest();
    const hb = crypto.createHash("sha256").update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
}

function verifyToken(token) {
    if (typeof token !== "string") return false;
    const dot = token.indexOf(".");
    if (dot <= 0) return false;
    const exp = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
    return safeEqual(sig, hmac(exp));
}

function parseCookies(req) {
    const out = {};
    const header = req.headers.cookie;
    if (!header) return out;
    for (const part of header.split(";")) {
        const eq = part.indexOf("=");
        if (eq > 0) out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
    }
    return out;
}

function isAuthed(req) {
    return verifyToken(parseCookies(req)[COOKIE_NAME]);
}

function isHttps(req) {
    return req.headers["x-forwarded-proto"] === "https";
}

function sessionCookie(req, token, maxAgeSec) {
    let c = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
    if (isHttps(req)) c += "; Secure";
    return c;
}

// ---------- 防爆破（单用户场景，全局计数） ----------

let failures = 0;
let lockedUntil = 0;

// ---------- 工具 ----------

function send(res, status, body, headers) {
    res.writeHead(status, Object.assign({ "Cache-Control": "no-store" }, headers));
    res.end(body);
}

function sendJson(res, status, obj) {
    send(res, status, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8" });
}

function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on("data", (chunk) => {
            size += chunk.length;
            if (size > limit) {
                reject(Object.assign(new Error("body too large"), { status: 413 }));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });
}

// ---------- API ----------

async function handleLogin(req, res) {
    const now = Date.now();
    if (now < lockedUntil) {
        sendJson(res, 429, { error: "尝试次数过多，请 " + Math.ceil((lockedUntil - now) / 60000) + " 分钟后再试" });
        return;
    }
    let body;
    try {
        body = JSON.parse((await readBody(req, 10 * 1024)).toString("utf8"));
    } catch {
        sendJson(res, 400, { error: "请求格式错误" });
        return;
    }
    const userOk = safeEqual(body.username || "", AUTH_USER);
    const passOk = safeEqual(body.password || "", AUTH_PASS);
    if (!(userOk && passOk)) {
        failures += 1;
        if (failures >= MAX_LOGIN_FAILURES) {
            lockedUntil = now + LOCKOUT_MS;
            failures = 0;
        }
        sendJson(res, 401, { error: "用户名或密码错误" });
        return;
    }
    failures = 0;
    send(res, 200, JSON.stringify({ ok: true }), {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": sessionCookie(req, issueToken(), SESSION_TTL_MS / 1000),
    });
}

function handleLogout(req, res) {
    send(res, 200, JSON.stringify({ ok: true }), {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": sessionCookie(req, "", 0),
    });
}

async function gameExists(id) {
    try {
        await fsp.access(path.join(GAME_DIR, id + ".jsdos"));
        return true;
    } catch {
        return false;
    }
}

async function handleGames(req, res) {
    let titles = {};
    try {
        titles = JSON.parse(await fsp.readFile(path.join(GAME_DIR, "games.json"), "utf8"));
    } catch {} // 没有清单文件也能工作，退化为用 id 当标题
    const games = [];
    for (const f of (await fsp.readdir(GAME_DIR)).sort()) {
        if (!f.endsWith(".jsdos")) continue;
        const id = f.slice(0, -".jsdos".length);
        if (!GAME_ID_RE.test(id)) continue;
        const meta = titles[id] || {};
        let saveMtime = null;
        try {
            saveMtime = (await fsp.stat(path.join(SAVES_DIR, id + ".jsdos"))).mtimeMs;
        } catch {}
        games.push({ id, title: meta.title || id, subtitle: meta.subtitle || "", saveMtime });
    }
    sendJson(res, 200, { games });
}

async function handleGetSave(req, res, id) {
    const file = path.join(SAVES_DIR, id + ".jsdos");
    let stat;
    try {
        stat = await fsp.stat(file);
    } catch {
        sendJson(res, 404, { error: "no save" });
        return;
    }
    res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": stat.size,
        "Cache-Control": "no-store",
        "X-Save-Mtime": String(stat.mtimeMs),
    });
    fs.createReadStream(file).pipe(res);
}

async function handlePutSave(req, res, id) {
    let body;
    try {
        body = await readBody(req, MAX_SAVE_BYTES);
    } catch (e) {
        sendJson(res, e.status || 500, { error: String(e.message) });
        return;
    }
    if (body.length === 0) {
        sendJson(res, 400, { error: "empty body" });
        return;
    }
    // 简单校验是 zip（.jsdos 变更包本质是 zip，magic = PK）
    if (!(body[0] === 0x50 && body[1] === 0x4b)) {
        sendJson(res, 400, { error: "not a jsdos bundle" });
        return;
    }
    const file = path.join(SAVES_DIR, id + ".jsdos");
    // 旧档转为备份，写入用临时文件 + rename 保证原子性
    try {
        await fsp.copyFile(file, path.join(BACKUP_DIR, id + "-" + Date.now() + ".jsdos"));
    } catch {} // 首次没有旧档，忽略
    const tmp = file + ".tmp";
    await fsp.writeFile(tmp, body);
    await fsp.rename(tmp, file);
    // 每个游戏只保留最近 MAX_BACKUPS 份备份
    const backups = (await fsp.readdir(BACKUP_DIR)).filter((f) => f.startsWith(id + "-")).sort();
    for (const old of backups.slice(0, Math.max(0, backups.length - MAX_BACKUPS))) {
        await fsp.unlink(path.join(BACKUP_DIR, old)).catch(() => {});
    }
    sendJson(res, 200, { ok: true, bytes: body.length });
}

// ---------- 静态文件 ----------

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".wasm": "application/wasm",
    ".png": "image/png",
    ".jsdos": "application/octet-stream",
    ".ico": "image/x-icon",
};

// 这些路径未登录也可访问（登录页自身及其依赖）
function isPublicPath(p) {
    return p === "/login.html" || p === "/login.js" || p === "/favicon.ico";
}

async function serveStatic(req, res, urlPath) {
    if (urlPath === "/") urlPath = "/index.html";
    const filePath = path.normalize(path.join(WEB_ROOT, urlPath));
    if (!filePath.startsWith(WEB_ROOT + path.sep)) {
        sendJson(res, 400, { error: "bad path" });
        return;
    }
    let stat;
    try {
        stat = await fsp.stat(filePath);
        if (!stat.isFile()) throw new Error("not a file");
    } catch {
        sendJson(res, 404, { error: "not found" });
        return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Content-Length": stat.size,
        // 大文件（wasm/游戏包）允许缓存一天但需校验，改版后刷新即可生效
        "Cache-Control": ext === ".html" || ext === ".js" ? "no-cache" : "public, max-age=86400",
        "Last-Modified": stat.mtime.toUTCString(),
    };
    const ims = req.headers["if-modified-since"];
    if (ims && new Date(ims).getTime() >= Math.floor(stat.mtimeMs / 1000) * 1000) {
        res.writeHead(304, headers);
        res.end();
        return;
    }
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
        res.end();
        return;
    }
    fs.createReadStream(filePath).pipe(res);
}

// ---------- 路由 ----------

const server = http.createServer(async (req, res) => {
    try {
        const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);

        // API
        if (urlPath === "/api/login" && req.method === "POST") return await handleLogin(req, res);
        if (urlPath === "/api/logout" && req.method === "POST") return handleLogout(req, res);
        if (urlPath === "/api/games") {
            if (!isAuthed(req)) return sendJson(res, 401, { error: "unauthorized" });
            if (req.method === "GET") return await handleGames(req, res);
            return sendJson(res, 405, { error: "method not allowed" });
        }
        const saveMatch = urlPath.match(/^\/api\/save\/([^/]+)$/);
        if (saveMatch) {
            if (!isAuthed(req)) return sendJson(res, 401, { error: "unauthorized" });
            const id = saveMatch[1];
            if (!GAME_ID_RE.test(id) || !(await gameExists(id))) {
                return sendJson(res, 404, { error: "unknown game" });
            }
            if (req.method === "GET") return await handleGetSave(req, res, id);
            if (req.method === "PUT" || req.method === "POST") return await handlePutSave(req, res, id);
            return sendJson(res, 405, { error: "method not allowed" });
        }
        if (urlPath.startsWith("/api/")) return sendJson(res, 404, { error: "not found" });

        // 静态文件（除登录页外全部需要登录）
        if (req.method !== "GET" && req.method !== "HEAD") {
            return sendJson(res, 405, { error: "method not allowed" });
        }
        if (!isPublicPath(urlPath) && !isAuthed(req)) {
            res.writeHead(302, { Location: "/login.html", "Cache-Control": "no-store" });
            return res.end();
        }
        return await serveStatic(req, res, urlPath);
    } catch (e) {
        console.error(e);
        sendJson(res, 500, { error: "internal error" });
    }
});

server.listen(PORT, HOST, () => {
    console.log(`dos-game server listening on http://${HOST}:${PORT}`);
    console.log(`web root: ${WEB_ROOT}`);
    console.log(`data dir: ${DATA_DIR}`);
});
