"use strict";

/**
 * Optional external heartbeat check-in (dead-man's switch).
 * Periodically POSTs a compact status JSON to a user-configured HTTPS endpoint
 * so an external receiver (e.g. Cloudflare Worker) can alert on total local outages.
 * Opt-in only (heartbeat_url empty and heartbeat_interval_min = 0 by default).
 */

const os = require("os");
const https = require("https");
const http = require("http");
const { URL } = require("url");
const { normalizeWebhookUrl } = require("./notify-webhooks");

let postOverride = null;

function setPostForTest(fn) {
  postOverride = fn || null;
}

function resetPostForTest() {
  postOverride = null;
}

function buildHeartbeatPayload({ snapshot = null, host = null, now = Date.now() } = {}) {
  const s = snapshot && typeof snapshot === "object" ? snapshot : {};
  let status = "unknown";
  if (s.paused) status = "paused";
  else if (s.lan_ok === false) status = "lan_down";
  else if (s.wan_ok === false) status = "wan_down";
  else if (s.dns_ok === false) status = "dns_down";
  else if (s.http_ok === false) status = "http_down";
  else if (s.lan_ok === true && s.wan_ok === true) status = "online";

  return {
    app: "internet-downtime-tracker",
    host: String(host || os.hostname() || "unknown").slice(0, 128),
    timestamp: new Date(now).toISOString(),
    ts_sec: Math.floor(now / 1000),
    status,
    lan_ok: s.lan_ok ?? null,
    wan_ok: s.wan_ok ?? null,
    dns_ok: s.dns_ok ?? null,
    http_ok: s.http_ok ?? null,
    latency_ms: s.latency_ms != null && Number.isFinite(Number(s.latency_ms)) ? Number(s.latency_ms) : null,
  };
}

function postJsonRaw(urlStr, payload, { token = "", timeoutMs = 6000 } = {}) {
  if (postOverride) {
    return Promise.resolve(postOverride(urlStr, payload, { token, timeoutMs }));
  }
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      resolve({ ok: false, status: 0, error: "Invalid URL" });
      return;
    }
    const body = JSON.stringify(payload);
    const headers = {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
      "User-Agent": "InternetDowntimeTracker/1.0",
    };
    const tok = String(token || "").trim();
    if (tok) headers.Authorization = `Bearer ${tok}`;
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method: "POST",
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        const code = res.statusCode || 0;
        resolve({
          ok: code >= 200 && code < 300,
          status: code,
          error: code >= 200 && code < 300 ? null : `HTTP ${code}`,
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    req.on("error", (err) => {
      resolve({ ok: false, status: 0, error: (err && err.message) || "request failed" });
    });
    req.write(body);
    req.end();
  });
}

async function sendHeartbeat({ url, token = "", snapshot = null, timeoutMs = 6000 } = {}) {
  const safeUrl = normalizeWebhookUrl(String(url || "").trim());
  if (!safeUrl || !safeUrl.toLowerCase().startsWith("https://")) {
    return { ok: false, status: 0, error: "Invalid or blocked heartbeat URL (HTTPS required)" };
  }
  const payload = buildHeartbeatPayload({ snapshot });
  const res = await postJsonRaw(safeUrl, payload, { token, timeoutMs });
  return {
    ok: !!(res && res.ok),
    status: (res && res.status) || 0,
    error: (res && res.error) || null,
    sent_at: Date.now() / 1000,
  };
}

function createHeartbeatScheduler({ db, monitor = null } = {}) {
  let timer = null;
  let initialTimer = null;
  let lastSentAt = null;
  let lastOk = null;
  let lastError = null;
  let inFlight = false;

  async function sendNow(overrides = {}) {
    if (inFlight) return { ok: false, status: 0, error: "Heartbeat already in flight" };
    const s = db ? db.getSettings() : {};
    const savedUrl = String(s.heartbeat_url || "").trim();
    const hasUrlOverride = overrides.url != null && String(overrides.url).trim() !== "";
    const url = hasUrlOverride ? String(overrides.url).trim() : savedUrl;
    const explicitToken =
      overrides.token != null && String(overrides.token).trim() !== ""
        ? String(overrides.token).trim()
        : null;
    const sameReceiver = !hasUrlOverride || (savedUrl !== "" && url === savedUrl);
    const token = explicitToken != null ? explicitToken : sameReceiver ? s.heartbeat_token : "";
    const snap = monitor && typeof monitor.snapshot === "function" ? monitor.snapshot() : null;
    inFlight = true;
    try {
      const res = await sendHeartbeat({ url, token, snapshot: snap });
      lastSentAt = res.sent_at || Date.now() / 1000;
      lastOk = !!res.ok;
      lastError = res.ok ? null : res.error || "Heartbeat failed";
      return res;
    } finally {
      inFlight = false;
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
  }

  function start() {
    stop();
    if (!db) return;
    const s = db.getSettings();
    const url = normalizeWebhookUrl(String(s.heartbeat_url || "").trim());
    const intervalMin = Number(s.heartbeat_interval_min || 0);
    if (!url || intervalMin <= 0) return;
    const intervalMs = Math.max(1, intervalMin) * 60_000;
    const tick = () => {
      sendNow().catch(() => {});
    };
    timer = setInterval(tick, intervalMs);
    if (timer.unref) timer.unref();
    initialTimer = setTimeout(tick, 10_000);
    if (initialTimer.unref) initialTimer.unref();
  }

  function status() {
    const s = db ? db.getSettings() : {};
    return {
      active: !!timer,
      configured: !!normalizeWebhookUrl(String(s.heartbeat_url || "").trim()),
      interval_min: Number(s.heartbeat_interval_min || 0),
      last_sent_at: lastSentAt,
      last_ok: lastOk,
      last_error: lastError,
    };
  }

  return { sendNow, start, stop, status };
}

module.exports = {
  buildHeartbeatPayload,
  sendHeartbeat,
  createHeartbeatScheduler,
  setPostForTest,
  resetPostForTest,
};
