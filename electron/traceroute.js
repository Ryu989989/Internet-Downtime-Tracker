"use strict";

/**
 * Devices-owned traceroute. Not in netcheck (pingHost/pingBurst only).
 * On-demand IPC — never snapshot() or monitor._tick.
 */

const { execFile } = require("child_process");
const net = require("net");
const { promisify } = require("util");
const { isPrivateOrLocalIp } = require("./port-scan");
const { isBlockedProbeHost } = require("./netcheck");

const execFileAsync = promisify(execFile);

const MAX_HOPS = 15;
const HOP_TIMEOUT_MS = 2000;
const TOTAL_TIMEOUT_MS = 30_000;

/** @type {null | ((cmd: string, args: string[]) => Promise<{ stdout?: string } | string>)} */
let runOverride = null;

function setRunTracerouteForTest(fn) {
  runOverride = fn;
}

function resetRunTracerouteForTest() {
  runOverride = null;
}

function parseTraceroute(stdout) {
  const hops = [];
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)\s+(.*)$/);
    if (!m) continue;
    const hop = Number(m[1]);
    if (!Number.isFinite(hop) || hop < 1) continue;
    const rest = m[2];
    const ipM = rest.match(/(\d{1,3}(?:\.\d{1,3}){3})/);
    const timedOut =
      !ipM && (/\*/.test(rest) || /timed out/i.test(rest) || /no response/i.test(rest));
    if (timedOut) {
      hops.push({ hop, ip: null, rtt_ms: null, timeout: true });
      continue;
    }
    const rtts = [...rest.matchAll(/<?([\d.]+)\s*ms/gi)].map((x) => Number(x[1]));
    const finite = rtts.filter((n) => Number.isFinite(n));
    hops.push({
      hop,
      ip: ipM ? ipM[1] : null,
      rtt_ms: finite.length ? Math.round(Math.min(...finite) * 10) / 10 : null,
      timeout: false,
    });
  }
  return hops;
}

function tracerouteArgs(host, { maxHops = MAX_HOPS, hopTimeoutMs = HOP_TIMEOUT_MS } = {}) {
  const hops = Math.min(30, Math.max(1, Number(maxHops) || MAX_HOPS));
  const wait = Math.min(10_000, Math.max(200, Number(hopTimeoutMs) || HOP_TIMEOUT_MS));
  if (process.platform === "win32") {
    return { cmd: "tracert", args: ["-d", "-h", String(hops), "-w", String(wait), host] };
  }
  return {
    cmd: "traceroute",
    args: ["-n", "-m", String(hops), "-w", String(Math.ceil(wait / 1000)), "-q", "1", host],
  };
}

function tracerouteTargetAllowed(host, { allowPublic = false } = {}) {
  const bare = String(host || "").trim().replace(/^\[|\]$/g, "");
  if (net.isIP(bare) === 6) return false;
  if (allowPublic) {
    return !isBlockedProbeHost(bare);
  }
  if (!isPrivateOrLocalIp(bare)) return false;
  return true;
}

async function tracerouteHost(host, opts = {}) {
  const target = String(host || "").trim();
  const maxHops = Math.min(30, Math.max(1, Number(opts.maxHops) || MAX_HOPS));
  const allowPublic = !!opts.allowPublic;
  if (!target) return { ok: false, ip: "", error: "Missing host", hops: [], hop_limit: maxHops };
  if (!tracerouteTargetAllowed(target, { allowPublic })) {
    const msg = allowPublic ? "Target must be a valid public IP" : "Target must be a private/local IP";
    return {
      ok: false,
      ip: target,
      error: msg,
      hops: [],
      hop_limit: maxHops,
    };
  }
  const { cmd, args } = tracerouteArgs(target, { ...opts, maxHops });
  try {
    const run =
      runOverride ||
      ((c, a) =>
        execFileAsync(c, a, {
          timeout: TOTAL_TIMEOUT_MS,
          windowsHide: true,
          maxBuffer: 1_000_000,
        }));
    const r = await run(cmd, args);
    const stdout = typeof r === "string" ? r : String((r && r.stdout) || "");
    const hops = parseTraceroute(stdout).slice(0, maxHops);
    return { ok: hops.length > 0, ip: target, hops, hop_limit: maxHops };
  } catch (err) {
    const stdout = String((err && err.stdout) || "");
    const hops = parseTraceroute(stdout).slice(0, maxHops);
    if (hops.length) return { ok: true, ip: target, hops, hop_limit: maxHops };
    return {
      ok: false,
      ip: target,
      error: (err && err.message) || "traceroute failed",
      hops: [],
      hop_limit: maxHops,
    };
  }
}

async function traceroutePublic(host, opts = {}) {
  const safe = String(host || "").trim();
  if (!safe) return { ok: false, ip: "", error: "Missing host", hops: [] };
  if (net.isIP(safe) === 6) return { ok: false, ip: safe, error: "IPv6 traceroute not supported", hops: [] };
  if (isBlockedProbeHost(safe)) {
    return { ok: false, ip: safe, error: "Blocked probe target", hops: [] };
  }
  const maxHops = Math.min(30, Math.max(1, Number(opts.maxHops) || MAX_HOPS));
  const hopTimeoutMs = Math.min(10_000, Math.max(200, Number(opts.hopTimeoutMs) || HOP_TIMEOUT_MS));
  return tracerouteHost(safe, { ...opts, allowPublic: true, maxHops, hopTimeoutMs });
}

/**
 * Summarize stored traceroute_hops rows into per-hop stats and timeline series.
 * @param {Array<{ run_at: number, target?: string, hop: number, ip: string|null, rtt_ms: number|null, timeout: number|boolean }>} rows
 */
function summarizeHopHistory(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const runSet = new Set();
  const byHop = new Map();

  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const hop = Math.trunc(Number(r.hop));
    const runAt = Number(r.run_at);
    if (!Number.isFinite(hop) || hop < 1 || !Number.isFinite(runAt)) continue;
    runSet.add(runAt);
    let entry = byHop.get(hop);
    if (!entry) {
      entry = {
        hop,
        ipCounts: new Map(),
        samples: 0,
        timeouts: 0,
        rtts: [],
        last_ms: null,
        last_at: -Infinity,
        series: [],
      };
      byHop.set(hop, entry);
    }
    const isTimeout = !!r.timeout;
    const rtt = r.rtt_ms != null && Number.isFinite(Number(r.rtt_ms)) ? Number(r.rtt_ms) : null;
    const ip = r.ip != null && String(r.ip).trim() !== "" ? String(r.ip).trim() : null;
    entry.samples += 1;
    if (isTimeout) entry.timeouts += 1;
    if (ip) entry.ipCounts.set(ip, (entry.ipCounts.get(ip) || 0) + 1);
    if (rtt != null) entry.rtts.push(rtt);
    if (runAt >= entry.last_at) {
      entry.last_at = runAt;
      entry.last_ms = rtt;
    }
    entry.series.push({ run_at: runAt, rtt_ms: rtt, timeout: isTimeout, ip });
  }

  const runs = [...runSet].sort((a, b) => a - b);
  const hops = [...byHop.values()]
    .sort((a, b) => a.hop - b.hop)
    .map((e) => {
      e.series.sort((a, b) => a.run_at - b.run_at);
      const ips = [...e.ipCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([ip]) => ip);
      const avg = e.rtts.length
        ? Math.round((e.rtts.reduce((s, n) => s + n, 0) / e.rtts.length) * 10) / 10
        : null;
      const min = e.rtts.length ? Math.round(Math.min(...e.rtts) * 10) / 10 : null;
      const max = e.rtts.length ? Math.round(Math.max(...e.rtts) * 10) / 10 : null;
      const lossPct = e.samples ? Math.round((e.timeouts / e.samples) * 1000) / 10 : 0;
      return {
        hop: e.hop,
        ip: ips[0] || null,
        ips,
        samples: e.samples,
        timeouts: e.timeouts,
        loss_pct: lossPct,
        avg_ms: avg,
        min_ms: min,
        max_ms: max,
        last_ms: e.last_ms,
        series: e.series,
      };
    });

  return { runs, hops };
}

/**
 * Correlate hop-2+ traceroute failures with WAN outages.
 * Returns a map of outage.id -> { matched, run_count, failing_hops, summary }.
 */
function correlateWanOutagesWithHops(outages, hopRows, { windowSec = 600, now = Date.now() / 1000 } = {}) {
  const outList = Array.isArray(outages) ? outages : [];
  const rows = Array.isArray(hopRows) ? hopRows : [];
  const runsByAt = new Map();
  for (const r of rows) {
    if (!r || !Number.isFinite(Number(r.run_at))) continue;
    const at = Number(r.run_at);
    let arr = runsByAt.get(at);
    if (!arr) {
      arr = [];
      runsByAt.set(at, arr);
    }
    arr.push(r);
  }
  const runEntries = [...runsByAt.entries()].sort((a, b) => a[0] - b[0]);
  const result = {};

  for (const o of outList) {
    if (!o || o.type !== "wan" || o.id == null) continue;
    const start = Number(o.started_at);
    const end = o.ended_at != null ? Number(o.ended_at) : now;
    if (!Number.isFinite(start)) continue;
    const winStart = start - windowSec;
    const winEnd = (Number.isFinite(end) ? end : now) + windowSec;

    const failing = new Map();
    let runCount = 0;

    for (const [runAt, hops] of runEntries) {
      if (runAt < winStart || runAt > winEnd) continue;
      runCount += 1;
      const hop1 = hops.find((h) => Number(h.hop) === 1);
      const hop1Ok = !hop1 || !hop1.timeout;
      if (!hop1Ok) continue;
      for (const h of hops) {
        const hopNum = Math.trunc(Number(h.hop));
        if (!Number.isFinite(hopNum) || hopNum < 2) continue;
        const isTimeout = !!h.timeout;
        const rtt = h.rtt_ms != null && Number.isFinite(Number(h.rtt_ms)) ? Number(h.rtt_ms) : null;
        if (!isTimeout && (rtt == null || rtt < 250)) continue;
        let rec = failing.get(hopNum);
        if (!rec) {
          rec = { hop: hopNum, ip: h.ip || null, timeout_count: 0, high_rtt_count: 0, max_rtt_ms: null };
          failing.set(hopNum, rec);
        }
        if (h.ip && !rec.ip) rec.ip = h.ip;
        if (isTimeout) rec.timeout_count += 1;
        if (rtt != null && rtt >= 250) {
          rec.high_rtt_count += 1;
          rec.max_rtt_ms = rec.max_rtt_ms == null ? rtt : Math.max(rec.max_rtt_ms, rtt);
        }
      }
    }

    const failingHops = [...failing.values()].sort((a, b) => a.hop - b.hop);
    if (failingHops.length > 0) {
      const hopNums = failingHops.map((h) => `hop ${h.hop}${h.ip ? ` (${h.ip})` : ""}`).join(", ");
      result[o.id] = {
        matched: true,
        run_count: runCount,
        failing_hops: failingHops,
        summary: `Hop 2+ anomaly near outage: ${hopNums}`,
      };
    } else if (runCount > 0) {
      result[o.id] = {
        matched: false,
        run_count: runCount,
        failing_hops: [],
        summary: "",
      };
    }
  }
  return result;
}

/**
 * Scheduled background traceroute runner (PingPlotter-style continuous per-hop history).
 * Independent of monitor._tick.
 */
function createTracerouteScheduler({ db, monitor = null, runFn = traceroutePublic } = {}) {
  let timer = null;
  let initialTimer = null;
  let running = false;
  let lastRunAt = null;
  let lastError = null;
  let runCounter = 0;

  async function runOnce(opts = {}) {
    if (running) return { ok: false, error: "Traceroute already running", hops: [] };
    if (!db) return { ok: false, error: "Database unavailable", hops: [] };
    const settings = db.getSettings();
    const target = String(opts.target || settings.traceroute_target || "1.1.1.1").trim();
    running = true;
    try {
      const res = await runFn(target, {
        maxHops: opts.maxHops || MAX_HOPS,
        hopTimeoutMs: opts.hopTimeoutMs || HOP_TIMEOUT_MS,
      });
      const runAt = Date.now() / 1000;
      lastRunAt = runAt;
      if (res && res.ok && Array.isArray(res.hops) && res.hops.length > 0) {
        db.insertTracerouteRun({ run_at: runAt, target, hops: res.hops });
        lastError = null;
        runCounter += 1;
        if (runCounter % 24 === 0 && typeof db.pruneTracerouteHops === "function") {
          try {
            db.pruneTracerouteHops();
          } catch {
            /* ignore */
          }
        }
        return { ok: true, target, run_at: runAt, hops: res.hops };
      }
      lastError = (res && res.error) || "Traceroute returned no hops";
      return { ok: false, target, run_at: runAt, error: lastError, hops: [] };
    } catch (err) {
      lastError = (err && err.message) || "Traceroute failed";
      return { ok: false, target, error: lastError, hops: [] };
    } finally {
      running = false;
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
    const settings = db.getSettings();
    const intervalMin = Number(settings.traceroute_interval_min || 0);
    if (intervalMin <= 0) return;
    const intervalMs = Math.max(1, intervalMin) * 60_000;
    const tick = async () => {
      if (monitor && (monitor.state.paused || monitor.state.probe_suppressed || monitor._suppressProbes)) {
        return;
      }
      try {
        await runOnce();
      } catch {
        /* ignore */
      }
    };
    timer = setInterval(tick, intervalMs);
    if (timer.unref) timer.unref();
    initialTimer = setTimeout(tick, 15_000);
    if (initialTimer.unref) initialTimer.unref();
  }

  function status() {
    const settings = db ? db.getSettings() : {};
    return {
      running,
      active: !!timer,
      interval_min: Number(settings.traceroute_interval_min || 0),
      target: String(settings.traceroute_target || "1.1.1.1"),
      last_run_at: lastRunAt,
      last_error: lastError,
    };
  }

  return { runOnce, start, stop, status };
}

module.exports = {
  MAX_HOPS,
  HOP_TIMEOUT_MS,
  parseTraceroute,
  tracerouteArgs,
  tracerouteHost,
  traceroutePublic,
  summarizeHopHistory,
  correlateWanOutagesWithHops,
  createTracerouteScheduler,
  setRunTracerouteForTest,
  resetRunTracerouteForTest,
};
