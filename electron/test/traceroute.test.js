"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const {
  parseTraceroute,
  tracerouteArgs,
  tracerouteHost,
  summarizeHopHistory,
  correlateWanOutagesWithHops,
  createTracerouteScheduler,
  setRunTracerouteForTest,
  resetRunTracerouteForTest,
  MAX_HOPS,
} = require("../traceroute");
const { TrackerDb } = require("../db");

afterEach(() => {
  resetRunTracerouteForTest();
});

const SAMPLE = `
Tracing route to 192.168.1.1 over a maximum of 15 hops

  1    <1 ms    <1 ms    <1 ms  192.168.1.1
  2     *        *        *     Request timed out.
  3    12 ms    11 ms    13 ms  10.0.0.1

Trace complete.
`;

describe("traceroute.js (not netcheck)", () => {
  it("parses tracert hops and honors hop cap", async () => {
    const hops = parseTraceroute(SAMPLE);
    assert.equal(hops.length, 3);
    assert.equal(hops[0].hop, 1);
    assert.equal(hops[0].ip, "192.168.1.1");
    assert.equal(hops[0].rtt_ms, 1);
    assert.equal(hops[0].timeout, false);
    assert.equal(hops[1].timeout, true);
    assert.equal(hops[1].ip, null);
    assert.equal(hops[2].ip, "10.0.0.1");

    const { cmd, args } = tracerouteArgs("192.168.1.1", { maxHops: 15, hopTimeoutMs: 2000 });
    assert.ok(cmd === "tracert" || cmd === "traceroute");
    assert.ok(args.includes("15") || args.includes("-h") || args.includes("-m"));
    assert.equal(MAX_HOPS, 15);

    setRunTracerouteForTest(async (_cmd, a) => {
      assert.ok(a.includes("192.168.1.1"));
      return { stdout: SAMPLE };
    });
    const r = await tracerouteHost("192.168.1.1", { maxHops: 2 });
    assert.equal(r.ok, true);
    assert.equal(r.hop_limit, 2);
    assert.equal(r.hops.length, 2);

    setRunTracerouteForTest(async () => {
      throw new Error("must not spawn traceroute for public/v6");
    });
    const pub = await tracerouteHost("8.8.8.8");
    assert.equal(pub.ok, false);
    assert.match(pub.error, /private\/local/i);
    assert.deepEqual(pub.hops, []);
    const v6pub = await tracerouteHost("2001:4860:4860::8888");
    assert.equal(v6pub.ok, false);
    assert.match(v6pub.error, /private\/local/i);
    const v6ula = await tracerouteHost("fd12:3456:789a::1");
    assert.equal(v6ula.ok, false);

    const netcheck = fs.readFileSync(path.join(__dirname, "..", "netcheck.js"), "utf8");
    assert.doesNotMatch(netcheck, /tracerouteHost/);
    assert.doesNotMatch(netcheck, /tracert/);
    const exported = require("../netcheck");
    assert.equal(typeof exported.pingHost, "function");
    assert.equal(exported.tracerouteHost, undefined);
  });
});

describe("continuous traceroute history and WAN correlation", () => {
  it("stores, summarizes, and prunes per-hop traceroute history in SQLite", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "idt-trace-"));
    const db = await TrackerDb.open(path.join(tmpDir, "test.db"));
    try {
      const now = Math.floor(Date.now() / 1000);
      db.insertTracerouteRun({
        run_at: now - 300,
        target: "1.1.1.1",
        hops: [
          { hop: 1, ip: "192.168.1.1", rtt_ms: 1.2, timeout: false },
          { hop: 2, ip: "10.10.0.1", rtt_ms: 14.5, timeout: false },
          { hop: 3, ip: null, rtt_ms: null, timeout: true },
        ],
      });
      db.insertTracerouteRun({
        run_at: now - 60,
        target: "1.1.1.1",
        hops: [
          { hop: 1, ip: "192.168.1.1", rtt_ms: 1.8, timeout: false },
          { hop: 2, ip: "10.10.0.1", rtt_ms: 20.5, timeout: false },
          { hop: 3, ip: "172.16.0.1", rtt_ms: 30.0, timeout: false },
        ],
      });
      // Old run to verify pruning
      db.insertTracerouteRun({
        run_at: now - 20 * 86400,
        target: "1.1.1.1",
        hops: [{ hop: 1, ip: "192.168.1.1", rtt_ms: 1.0, timeout: false }],
      });

      db.updateSettings({ traceroute_retention_days: 365 });
      assert.equal(db.getSettings().traceroute_retention_days, 365);

      db.pruneTracerouteHops(14);
      const rows = db.listTracerouteHops({ target: "1.1.1.1" });
      assert.equal(rows.length, 6);

      // When capped by limit, listTracerouteHops must keep the newest runs (ordered ASC).
      const capped = db.listTracerouteHops({ target: "1.1.1.1", limit: 3 });
      assert.equal(capped.length, 3);
      assert.ok(capped.every((r) => r.run_at === now - 60));

      const summary = summarizeHopHistory(rows);
      assert.equal(summary.runs.length, 2);
      assert.equal(summary.hops.length, 3);
      assert.equal(summary.hops[0].hop, 1);
      assert.equal(summary.hops[0].loss_pct, 0);
      assert.equal(summary.hops[0].avg_ms, 1.5);
      assert.equal(summary.hops[2].hop, 3);
      assert.equal(summary.hops[2].loss_pct, 50);
      assert.equal(summary.hops[2].ip, "172.16.0.1");
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("correlates hop-2+ failures with WAN outages when hop 1 is healthy", () => {
    const t = 1_700_000_000;
    const outages = [
      { id: 10, type: "wan", started_at: t, ended_at: t + 120 },
      { id: 11, type: "lan", started_at: t, ended_at: t + 120 },
      { id: 12, type: "wan", started_at: t + 5000, ended_at: t + 5060 },
    ];
    const hopRows = [
      // During outage 10: hop 1 OK, hop 2 timed out, hop 3 high latency
      { run_at: t + 30, hop: 1, ip: "192.168.1.1", rtt_ms: 1.0, timeout: 0 },
      { run_at: t + 30, hop: 2, ip: "10.0.0.1", rtt_ms: null, timeout: 1 },
      { run_at: t + 30, hop: 3, ip: "203.0.113.5", rtt_ms: 310, timeout: 0 },
      // During outage 12: hop 1 also timed out -> local failure, should not correlate hop 2+
      { run_at: t + 5020, hop: 1, ip: null, rtt_ms: null, timeout: 1 },
      { run_at: t + 5020, hop: 2, ip: null, rtt_ms: null, timeout: 1 },
    ];
    const corr = correlateWanOutagesWithHops(outages, hopRows);
    assert.equal(corr[10].matched, true);
    assert.equal(corr[10].failing_hops.length, 2);
    assert.equal(corr[10].failing_hops[0].hop, 2);
    assert.equal(corr[10].failing_hops[1].hop, 3);
    assert.match(corr[10].summary, /hop 2/i);
    assert.equal(corr[11], undefined);
    assert.equal(corr[12].matched, false);
  });

  it("createTracerouteScheduler runs on demand and stores hops", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "idt-sched-"));
    const db = await TrackerDb.open(path.join(tmpDir, "test.db"));
    try {
      const sched = createTracerouteScheduler({
        db,
        runFn: async (target) => ({
          ok: true,
          ip: target,
          hops: [
            { hop: 1, ip: "192.168.1.1", rtt_ms: 1.0, timeout: false },
            { hop: 2, ip: "1.1.1.1", rtt_ms: 12.3, timeout: false },
          ],
        }),
      });
      // Default interval is 0 -> start() does not arm timer
      sched.start();
      assert.equal(sched.status().active, false);
      const res = await sched.runOnce();
      assert.equal(res.ok, true);
      assert.equal(res.target, "1.1.1.1");
      assert.equal(db.listTracerouteHops({ target: "1.1.1.1" }).length, 2);
      sched.stop();
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
