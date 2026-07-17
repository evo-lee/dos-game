"use strict";

/**
 * 游戏页（play.html?game=<id>）：启动 js-dos 并维护该游戏的云存档同步
 *  - 启动时从 /api/save/<id> 拉取服务器存档作为变更层（changes bundle）
 *  - 每 60 秒自动把 ci.persist() 的变更层上传到服务器（内容有变化才传）
 *  - 「保存到云端」按钮 / js-dos 界面里的存档按钮 → 立即上传
 *  - 页面隐藏/关闭时尽力再同步一次
 */

const SYNC_INTERVAL_MS = 60 * 1000;

const GAME_ID = new URLSearchParams(location.search).get("game") || "";
const BUNDLE_URL = "/game/" + encodeURIComponent(GAME_ID) + ".jsdos";
const SAVE_URL = "/api/save/" + encodeURIComponent(GAME_ID);

const statusEl = document.getElementById("status");
const syncBtn = document.getElementById("syncBtn");
const titleEl = document.getElementById("gameTitle");

let ci = null;
let lastHashHex = null;
let syncing = false;

function setStatus(text, cls) {
    statusEl.textContent = text;
    statusEl.className = cls || "";
}

function goLogin() {
    location.href = "/login.html";
}

async function sha256Hex(bytes) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function loadGameMeta() {
    const resp = await fetch("/api/games", { cache: "no-store" });
    if (resp.status === 401) {
        goLogin();
        throw new Error("unauthorized");
    }
    const { games } = await resp.json();
    const meta = games.find((g) => g.id === GAME_ID);
    if (!meta) throw new Error("未知游戏：" + (GAME_ID || "(空)"));
    titleEl.textContent = meta.title;
    document.title = meta.title + " · DOS 游戏库";
    return meta;
}

async function fetchServerSave() {
    const resp = await fetch(SAVE_URL, { cache: "no-store" });
    if (resp.status === 401) {
        goLogin();
        throw new Error("unauthorized");
    }
    if (!resp.ok) return null; // 404 = 还没有云存档
    const blob = await resp.blob();
    // 记录初始哈希，避免刚启动就把同样的内容传回去
    lastHashHex = await sha256Hex(new Uint8Array(await blob.arrayBuffer()));
    return URL.createObjectURL(blob);
}

async function syncToCloud(opts) {
    const keepalive = !!(opts && opts.keepalive);
    if (!ci || syncing) return;
    syncing = true;
    if (!keepalive) {
        syncBtn.disabled = true;
        setStatus("正在同步…");
    }
    try {
        const data = await ci.persist();
        if (!data || data.length === 0) {
            setStatus("暂无存档变化");
            return;
        }
        const hash = await sha256Hex(data);
        if (hash === lastHashHex) {
            setStatus("云存档已是最新 " + new Date().toLocaleTimeString());
            return;
        }
        const resp = await fetch(SAVE_URL, {
            method: "PUT",
            body: data,
            keepalive: keepalive,
        });
        if (resp.status === 401) {
            goLogin();
            return;
        }
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        lastHashHex = hash;
        setStatus("已同步到云端 " + new Date().toLocaleTimeString(), "ok");
    } catch (e) {
        console.error("sync failed", e);
        setStatus("同步失败，稍后自动重试", "err");
    } finally {
        syncing = false;
        syncBtn.disabled = !ci;
    }
}

async function main() {
    await loadGameMeta();

    let changesUrl = null;
    try {
        changesUrl = await fetchServerSave();
    } catch (e) {
        if (String(e.message) === "unauthorized") return;
        console.warn("拉取云存档失败，以无存档方式启动", e);
    }

    emulators.pathPrefix = "/vendor/jsdos/";
    const instance = Dos(document.getElementById("jsdos"), {
        noSocialLinks: true,
        withExperimentalApi: false,
    });

    setStatus(changesUrl ? "已找到云存档，正在启动…" : "无云存档，全新开始…");
    // run(bundleUrl, changesUrl?, persistKey?)：传 changesUrl 时以服务器存档为准
    ci = await instance.run(BUNDLE_URL, changesUrl || undefined);
    if (changesUrl) URL.revokeObjectURL(changesUrl);

    // 劫持 js-dos 界面里的存档按钮：改为直接同步到云端
    if (instance.layers && typeof instance.layers.setOnSave === "function") {
        instance.layers.setOnSave(() => syncToCloud());
    }

    syncBtn.disabled = false;
    setStatus(changesUrl ? "云存档已载入，游戏中读档即可" : "开始游戏吧", "ok");

    setInterval(() => syncToCloud(), SYNC_INTERVAL_MS);
    syncBtn.addEventListener("click", () => syncToCloud());
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") syncToCloud({ keepalive: true });
    });
    window.addEventListener("pagehide", () => syncToCloud({ keepalive: true }));
}

main().catch((e) => {
    console.error(e);
    setStatus("启动失败：" + e.message, "err");
});
