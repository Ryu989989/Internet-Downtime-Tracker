"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  buildHeartbeatPayload,
  sendHeartbeat,
  createHeartbeatScheduler,
  setPostForTest,
  resetPostForTest,
} = require("../heartbeat");
const { TrackerDb } = require("../db");

afterEach(() => {
  resetPostForTest();
});

describe("external heartbeat", () => {
  it("builds compact status payload from monitor snapshot", () => {
    const p = buildHeartbeatPayload({
      snapshot: { lan_ok: true, wan_ok: true, dns_ok: true, http_ok: true, latency_ms: 11.4 },
      host: "WORKSTATION",
      now: 1_700_000_000_000,
    });
    assert.equal(p.app, "internet-downtime-tracker");
    assert.equal(p.host, "WORKSTATION");
    assert.equal(p.status, "online");
    assert.equal(p.latency_ms, 11.4);
    assert.equal(p.ts_sec, 1_700_000_000);

    const wanDown = buildHeartbeatPayload({
      snapshot: { lan_ok: true, wan_ok: false },
    });
    assert.equal(wanDown.status, "wan_down");
  });

  it("rejects blocked/non-HTTPS public URLs and sends bearer token on valid HTTPS URL", async () => {
    const bad = await sendHeartbeat({ url: "http://127.0.0.1:8080/hook" });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /blocked|invalid/i);

    const badPublicHttp = await sendHeartbeat({ url: "http://example.com/hook" });
    assert.equal(badPublicHttp.ok, false);

    const badPrivateHttp = await sendHeartbeat({ url: "http://192.168.1.50:8080/hook", token: "secret" });
    assert.equal(badPrivateHttp.ok, false);
    assert.match(badPrivateHttp.error, /HTTPS/i);

    let captured = null;
    setPostForTest((url, payload, opts) => {
      captured = { url, payload, opts };
      return { ok: true, status: 200, error: null };
    });

    const ok = await sendHeartbeat({
      url: "https://heartbeat.example.com/checkin",
      token: "secret-tok",
      snapshot: { lan_ok: true, wan_ok: true, dns_ok: true, http_ok: true, latency_ms: 9.2 },
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.status, 200);
    assert.equal(captured.url, "https://heartbeat.example.com/checkin");
    assert.equal(captured.opts.token, "secret-tok");
    assert.equal(captured.payload.status, "online");
  });

  it("scheduler stays inactive by default and respects db settings + redacts token", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "idt-hb-"));
    const db = await TrackerDb.open(path.join(tmpDir, "test.db"));
    try {
      const sched = createHeartbeatScheduler({
        db,
        monitor: { snapshot: () => ({ lan_ok: true, wan_ok: true, dns_ok: true, http_ok: true }) },
      });
      sched.start();
      assert.equal(sched.status().active, false);
      assert.equal(sched.status().configured, false);

      db.updateSettings({
        heartbeat_url: "https://heartbeat.example.com/ping",
        heartbeat_interval_min: 5,
        heartbeat_token: "top-secret-token",
      });
      const pub = db.getSettingsPublic();
      assert.equal(pub.heartbeat_token, "");
      assert.equal(db.getSettings().heartbeat_token, "top-secret-token");

      let lastOpts = null;
      setPostForTest((_u, _p, opts) => {
        lastOpts = opts;
        return { ok: true, status: 204, error: null };
      });
      const res = await sched.sendNow({ url: "https://heartbeat.example.com/ping" });
      assert.equal(res.ok, true);
      assert.equal(lastOpts.token, "top-secret-token");
      assert.equal(sched.status().last_ok, true);

      // Changing receiver URL without typing a new token must NOT leak the stored token.
      const resOther = await sched.sendNow({ url: "https://other-receiver.example.com/ping" });
      assert.equal(resOther.ok, true);
      assert.equal(lastOpts.token, "");

      sched.start();
      assert.equal(sched.status().active, true);
      sched.stop();
      assert.equal(sched.status().active, false);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
