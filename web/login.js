"use strict";

const form = document.getElementById("form");
const btn = document.getElementById("btn");
const errorEl = document.getElementById("error");

form.addEventListener("submit", async (e) => {
    e.preventDefault();
    btn.disabled = true;
    errorEl.textContent = "";
    try {
        const resp = await fetch("/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: document.getElementById("username").value,
                password: document.getElementById("password").value,
            }),
        });
        if (resp.ok) {
            location.href = "/";
            return;
        }
        const data = await resp.json().catch(() => ({}));
        errorEl.textContent = data.error || "登录失败（" + resp.status + "）";
    } catch {
        errorEl.textContent = "网络错误，请重试";
    }
    btn.disabled = false;
});
