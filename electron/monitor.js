"use strict";

const {
  probe: runProbe,
  getActiveAdapter,
  pingBurst,
  isMonitorStale,
  parseWanTargets,
} = require("./netcheck");
const { layerPillTips } = require("./uptime-bar");
const { notify: notifyChannels } = require("./notify-webhooks");
const { statusHeadline, layerPills } = require("./status-copy");

const ADAPTER_EVERY_N = 30;
const QUALITY_EVERY_N = 6;
const QUALITY_TARGET = "1.1.1.1";
const OUTAGE_TYPES = ["lan", "wan", "dns", "http"];

function liveAdapterSnapshot(adapter) {
  if (!adapter) return null;
  return {
    name: adapter.name || null,
    type: adapter.type || null,
    signal: adapter.signal != null ? adapter.signal : null,
    ssid: adapter.ssid || null,
    bssid: adapter.bssid || null,
    band: adapter.band || null,
    channel: adapter.channel != null ? adapter.channel : null,
    rssi: adapter.rssi != null ? adapter.rssi : null,
    tx_mbps: adapter.tx_mbps != null ? adapter.tx_mbps : null,
    rx_mbps: adapter.rx_mbps != null ? adapter.rx_mbps : null,
    mac: adapter.mac || null,
    description: adapter.description || null,
    state: adapter.state || null,
    radio_type: adapter.radio_type || null,
    auth: adapter.auth || null,
    cipher: adapter.cipher || null,
  };
}

function adapterRefreshEveryN(adapter) {
  return adapter && adapter.type === "wifi" ? QUALITY_EVERY_N : ADAPTER_EVERY_N;
}

function buildIncidentSnapshot(state, type) {
  const adapter = liveAdapterSnapshot(state && state.adapter);
  return {
    at: Date.now() / 1000,
    type,
    adapter,
    gateway: state.gateway || null,
    latency_ms: state.latency_ms != null ? state.latency_ms : null,
    lan_ok: state.lan_ok,
    wan_ok: state.wan_ok,
    dns_ok: state.dns_ok,
    http_ok: state.http_ok,
    domain:
      type ||
      (state.lan_ok === false
        ? "lan"
        : state.wan_ok === false
          ? "wan"
          : state.dns_ok === false
            ? "dns"
            : state.http_ok === false
              ? "http"
              : null),
  };
}

/** Human-readable note captured when an outage opens (for techs / history). */
function buildAutoOutageNote(state, type) {
  const flag = (ok) => (ok === true ? "up" : ok === false ? "down" : "unknown");
  const layers = `LAN ${flag(state.lan_ok)}, WAN ${flag(state.wan_ok)}, DNS ${flag(state.dns_ok)}, HTTP ${flag(state.http_ok)}`;
  const gw = state.gateway ? ` Gateway ${state.gateway}.` : "";
  const lat =
    state.latency_ms != null && Number.isFinite(Number(state.latency_ms))
      ? ` Latency ${Math.round(Number(state.latency_ms))} ms.`
      : "";
  switch (String(type || "").toLowerCase()) {
    case "lan":
      return `Auto: LAN/gateway unreachable — local network path failed.${gw}${lat} Upper layers (WAN/DNS/HTTP) are not opened while LAN is down. Status: ${layers}.`;
    case "wan":
      return `Auto: WAN failed while LAN stayed up — local network OK; problem is past the gateway (ISP/upstream).${gw}${lat} Status: ${layers}.`;
    case "dns":
      return `Auto: DNS failed while LAN and WAN were up — name resolution problem (resolver or DNS path).${gw} Status: ${layers}.`;
    case "http":
      return `Auto: HTTP check failed while LAN, WAN, and DNS were up — web path issue or captive portal. Status: ${layers}.`;
    default:
      return `Auto: ${type} outage opened. Status: ${layers}.`;
  }
}

class Monitor {
  constructor(db, { probeFn = null, onState = null, onOutage = null, onDegradation = null, tracerouteFn = null, watchdogIntervalMs = 10_000, stallTimeoutMs = 60_000 } = {}) {
    this.db = db;
    this.probeFn = probeFn || null;
    this.tracerouteFn = tracerouteFn || null;
    this.onState = onState;
    this.onOutage = onOutage;
    this.onDegradation = onDegradation;
    this.state = {
      lan_ok: null,
      wan_ok: null,
      dns_ok: null,
      http_ok: null,
      http_cert_days: null,
      gateway: null,
      latency_ms: null,
      lan_method: null,
      adapter: null,
      paused: false,
      last_probe_at: null,
      lan_fail_streak: 0,
      wan_fail_streak: 0,
      dns_fail_streak: 0,
      http_fail_streak: 0,
      open_lan_id: null,
      open_wan_id: null,
      open_dns_id: null,
      open_http_id: null,
      started_at: Date.now() / 1000,
      probe_suppressed: false,
      quality: null,
      degraded: false,
      degraded_burst_count: 0,
      degraded_ok_count: 0,
    };
    this._timer = null;
    this._stopped = true;
    this._probeCount = 0;
    this._running = false;
    this._suppressProbes = false;
    /** Nested holders (scan + discovery + speedtest) — clear only at 0. */
    this._suppressDepth = 0;
    this._suppressCooldownUntil = 0;
    this._qualityRunning = false;
    /** Skip closing open outages for N successful layer updates after resume. */
    this._resumeGraceTicks = 0;
    /** Bumped on pause/suppress so in-flight probes are ignored after await. */
    this._probeGen = 0;
    /** Debounce for degradation detection. */
    this._degradeThreshold = 3;
    /** Traceroute already fired for this outage id to avoid loops. */
    this._tracerouteFired = new Set();
    /** Last good poll interval — fallback when getSettings() throws. */
    this._lastIntervalMs = 5000;
    this._watchdogIntervalMs = watchdogIntervalMs;
    this._stallTimeoutMs = stallTimeoutMs;
    this._watchdog = null;
    this._tickStartedAt = 0;
  }

  start() {
    if (!this._stopped) return;
    this._stopped = false;
    this._watchdog = setInterval(() => this._checkStall(), this._watchdogIntervalMs);
    this._watchdog.unref?.();
    this._bootstrap().finally(() => this._scheduleNext());
  }

  stop() {
    this._stopped = true;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._watchdog) {
      clearInterval(this._watchdog);
      this._watchdog = null;
    }
  }

  restart() {
    this.stop();
    this._running = false;
    this._probeGen += 1;
    this._suppressDepth = 0;
    this._suppressProbes = false;
    this._suppressCooldownUntil = 0;
    this.state.probe_suppressed = false;
    this._resetFailStreaks();
    this.state.paused = false;
    this.start();
    this._emit();
  }

  pause() {
    this.state.paused = true;
    this._probeGen += 1;
    this._emit();
  }

  resume() {
    this.state.paused = false;
    this._emit();
  }

  togglePause() {
    this.state.paused = !this.state.paused;
    this._emit();
    return this.state.paused;
  }

  /**
   * Suppress probe cycles (e.g. during Ookla speedtest) without flipping
   * user Pause. On release, ignore failure streaks for a short cool-down
   * so saturated-link blips do not open outages.
   */
  setProbeSuppress(active, { cooldownMs = 8000 } = {}) {
    if (active) {
      this._suppressDepth = (this._suppressDepth || 0) + 1;
      this._suppressProbes = true;
      this._suppressCooldownUntil = 0;
      this._resetFailStreaks();
      this.state.probe_suppressed = true;
      this._probeGen += 1;
    } else {
      this._suppressDepth = Math.max(0, (this._suppressDepth || 0) - 1);
      if (this._suppressDepth > 0) {
        // Another holder still needs suppress (e.g. scan + discovery overlap).
        this._emit();
        return;
      }
      this._suppressProbes = false;
      this._suppressCooldownUntil = Date.now() + Math.max(0, Number(cooldownMs) || 0);
      this._resetFailStreaks();
      this.state.probe_suppressed = false;
    }
    this._emit();
  }

  snapshot() {
    const tNow = Date.now() / 1000;
    let settings = { poll_interval_s: 5 };
    let open = [];
    let uptime_streak_s = 0;
    let dbOk = true;
    try {
      settings = this.db.getSettings();
      open = this.db.getOpenOutages();
      if (!open.length) {
        const lastClosed = this.db._get(
          `SELECT ended_at FROM outages WHERE ended_at IS NOT NULL
           ORDER BY ended_at DESC LIMIT 1`
        );
        const baseline =
          lastClosed && lastClosed.ended_at != null
            ? Math.max(lastClosed.ended_at, this.state.started_at)
            : this.state.started_at;
        uptime_streak_s = Math.max(0, tNow - baseline);
      }
    } catch (err) {
      dbOk = false;
      try {
        console.error("snapshot db read failed; using live probe state", err);
      } catch {
        /* ignore */
      }
      // Live lan/wan/dns/http flags remain authoritative; skip inventing outage rows.
      open = [];
      uptime_streak_s = Math.max(0, tNow - this.state.started_at);
    }
    const in_outage = open.length > 0;
    const domains = [...new Set(open.map((o) => o.type))];
    const failure_domain = domains.length > 1 ? "mixed" : domains[0] || null;
    const poll_interval_s = settings.poll_interval_s ?? 5;
    const monitor_stale = isMonitorStale({
      last_probe_at: this.state.last_probe_at,
      poll_interval_s,
      paused: this.state.paused,
      probe_suppressed: this.state.probe_suppressed,
      now: tNow,
    });
    const head = statusHeadline({
      paused: this.state.paused,
      monitor_stale,
      probe_suppressed: !!this.state.probe_suppressed,
      lan_ok: this.state.lan_ok,
      wan_ok: this.state.wan_ok,
      dns_ok: this.state.dns_ok,
      http_ok: this.state.http_ok,
    });
    return {
      status_title: head.title,
      status_sub: head.sub,
      layer_pills: layerPills({
        lan_ok: this.state.lan_ok,
        wan_ok: this.state.wan_ok,
        dns_ok: this.state.dns_ok,
        http_ok: this.state.http_ok,
      }),
      lan_ok: this.state.lan_ok,
      wan_ok: this.state.wan_ok,
      dns_ok: this.state.dns_ok,
      http_ok: this.state.http_ok,
      http_cert_days: this.state.http_cert_days ?? null,
      http_url: settings.http_url || null,
      gateway: this.state.gateway,
      latency_ms: this.state.latency_ms,
      lan_method: this.state.lan_method,
      adapter: liveAdapterSnapshot(this.state.adapter),
      paused: this.state.paused,
      probe_suppressed: !!this.state.probe_suppressed,
      last_probe_at: this.state.last_probe_at,
      poll_interval_s,
      open_outages: open,
      failure_domain,
      layer_tips: layerPillTips({
        lan_ok: this.state.lan_ok,
        wan_ok: this.state.wan_ok,
        dns_ok: this.state.dns_ok,
        http_ok: this.state.http_ok,
        latency_ms: this.state.latency_ms,
        failure_domain,
        last_probe_at: this.state.last_probe_at,
        quality: this.state.quality,
        http_cert_days: this.state.http_cert_days,
        http_url: settings.http_url || null,
      }),
      monitor_started_at: this.state.started_at,
      in_outage,
      uptime_streak_s: Math.round(uptime_streak_s * 10) / 10,
      monitor_stale,
      quality: this.state.quality,
      degraded: this.state.degraded,
      db_degraded: !dbOk,
    };
  }

  processResult(result, debounceFail = 2) {
    this._applyProbe(result, debounceFail, true);
  }

  _resetFailStreaks() {
    this.state.lan_fail_streak = 0;
    this.state.wan_fail_streak = 0;
    this.state.dns_fail_streak = 0;
    this.state.http_fail_streak = 0;
  }

  _emit() {
    if (!this.onState) return;
    try {
      this.onState({ ...this.state });
    } catch (err) {
      console.error("on_state callback failed", err);
    }
  }

  _notifyOutage(event) {
    if (!this.onOutage) return;
    try {
      this.onOutage(event);
    } catch (err) {
      console.error("on_outage callback failed", err);
    }
  }

  _openKey(type) {
    return `open_${type}_id`;
  }

  _streakKey(type) {
    return `${type}_fail_streak`;
  }

  _adoptOpenOutageIds() {
    for (const type of OUTAGE_TYPES) {
      const open = this.db.getOpenOutage(type);
      this.state[this._openKey(type)] = open ? open.id : null;
    }
  }

  async _runProbe() {
    if (this.probeFn) return this.probeFn();
    const s = this.db.getSettings();
    return runProbe({
      wanTargets: s.wan_targets,
      dnsResolver: s.dns_resolver,
      httpUrl: s.http_url,
    });
  }

  async _maybeRefreshAdapter() {
    const every = adapterRefreshEveryN(this.state.adapter);
    if (this._probeCount % every !== 0 && this.state.adapter) return;
    try {
      this.state.adapter = await getActiveAdapter();
    } catch {
      /* keep prior */
    }
  }

  async _maybeQualityBurst() {
    if (this._suppressProbes || this.state.paused) return;
    if (!this.state.lan_ok) return;
    if (this._probeCount % QUALITY_EVERY_N !== 0) return;
    if (this._qualityRunning) return;
    this._qualityRunning = true;
    try {
      const q = await pingBurst(QUALITY_TARGET, { count: 4, timeoutS: 1.2 });
      this.state.quality = q;
      this._evaluateDegradation(q);
      this._emit();
    } catch (err) {
      console.error("quality burst failed", err);
    } finally {
      this._qualityRunning = false;
    }
  }

  _evaluateDegradation(q) {
    if (!q || typeof q !== "object") return;
    const settings = this.db.getSettings();
    const lossTh = Number(settings.degradation_loss_pct || 0);
    const latTh = Number(settings.degradation_latency_ms || 0);
    const jitTh = Number(settings.degradation_jitter_ms || 0);
    if (lossTh <= 0 && latTh <= 0 && jitTh <= 0) return;

    const loss = q.loss_pct != null ? Number(q.loss_pct) : 0;
    const lat = q.latency_avg_ms != null ? Number(q.latency_avg_ms) : 0;
    const jit = q.jitter_ms != null ? Number(q.jitter_ms) : 0;
    const breach =
      (lossTh > 0 && loss >= lossTh) ||
      (latTh > 0 && lat >= latTh) ||
      (jitTh > 0 && jit >= jitTh);

    if (breach) {
      this.state.degraded_ok_count = 0;
      this.state.degraded_burst_count += 1;
    } else {
      this.state.degraded_ok_count += 1;
      if (this.state.degraded_ok_count >= Math.max(1, this._degradeThreshold)) {
        this.state.degraded_burst_count = 0;
      }
    }

    const wasDegraded = this.state.degraded;
    const isDegraded = this.state.degraded_burst_count >= this._degradeThreshold;
    this.state.degraded = isDegraded;

    if (!wasDegraded && isDegraded) {
      this._notifyDegradation("enter", q, settings);
      try {
        this.db.insertDegradationWindow({
          started_at: Date.now() / 1000,
          loss_pct: loss,
          jitter_ms: jit,
          latency_avg_ms: lat,
          notes: "Degraded burst",
        });
      } catch (err) {
        console.error("insert degradation window failed", err);
      }
    } else if (wasDegraded && !isDegraded) {
      this._notifyDegradation("exit", q, settings);
      try {
        const open = this.db.getOpenDegradationWindow();
        if (open) {
          const now = Date.now() / 1000;
          this.db.closeDegradationWindow(open.id, now, "Recovered");
        }
      } catch (err) {
        console.error("close degradation window failed", err);
      }
    }
  }

  _notifyDegradation(action, q, settings) {
    try {
      const title =
        action === "enter"
          ? "Connection degraded"
          : "Connection recovered from degradation";
      const body =
        action === "enter"
          ? { loss_pct: q.loss_pct, latency_avg_ms: q.latency_avg_ms, jitter_ms: q.jitter_ms }
          : { previous_loss_pct: q.loss_pct, previous_latency_avg_ms: q.latency_avg_ms, previous_jitter_ms: q.jitter_ms };
      notifyChannels({
        urls: settings.notify_webhooks_json,
        quietHours: settings.notify_quiet_hours_json,
        settings,
        event: action === "enter" ? "degraded" : "degraded_recovery",
        title,
        body,
      });
      if (typeof this.onDegradation === "function") {
        this.onDegradation({ action, title });
      }
    } catch (err) {
      console.error("degradation notify failed", err);
    }
  }

  _maybeAutoTraceroute(type, outageId) {
    if (type !== "wan" && type !== "dns") return;
    if (!this.tracerouteFn) return;
    const settings = this.db.getSettings();
    if (!settings.auto_traceroute_on_outage) return;
    const parsedTargets = parseWanTargets(settings.wan_targets || "", []);
    const target = parsedTargets && parsedTargets.length ? parsedTargets[0][0] : QUALITY_TARGET;
    if (this._tracerouteFired.has(outageId)) return;
    this._tracerouteFired.add(outageId);
    // Keep set small
    if (this._tracerouteFired.size > 20) {
      const first = this._tracerouteFired.values().next().value;
      this._tracerouteFired.delete(first);
    }
    void (async () => {
      try {
        const result = await this.tracerouteFn(target, { maxHops: 15, hopTimeoutMs: 2000 });
        this.db.mergeOutageSnapshot(outageId, { traceroute: result });
      } catch (err) {
        console.error("auto traceroute failed", err);
      }
    })();
  }

  async _bootstrap() {
    try {
      const result = await this._runProbe();
      // Adopt only — do not close on a single flaky resume probe.
      this._adoptOpenOutageIds();
      this._resumeGraceTicks = 1;
      this._applyProbe(result, 2, false);
      this._probeCount = 1;
      await this._maybeRefreshAdapter();
    } catch (err) {
      console.error("initial probe failed", err);
      // Still adopt open IDs so a later success can close prior-session outages.
      this._adoptOpenOutageIds();
      this._resumeGraceTicks = 1;
    }
  }

  _checkStall() {
    if (this._stopped) return;
    if (this._running && Date.now() - this._tickStartedAt > this._stallTimeoutMs) {
      console.error("monitor watchdog: tick hung, recovering");
      this._running = false;
      this._probeGen += 1;
      this._scheduleNext();
      return;
    }
    if (!this._running && !this._timer) {
      console.error("monitor watchdog: loop dead, rescheduling");
      this._scheduleNext();
    }
  }

  _scheduleNext() {
    if (this._stopped) return;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    let interval = this._lastIntervalMs;
    try {
      const settings = this.db.getSettings();
      // Min 2s matches settings clamp; avoids timer storms under slow probes.
      const next = Math.max(2000, Number(settings.poll_interval_s ?? 5) * 1000);
      if (Number.isFinite(next)) {
        interval = next;
        this._lastIntervalMs = next;
      }
    } catch (err) {
      console.error("scheduleNext settings read failed; using last interval", err);
    }
    this._timer = setTimeout(() => this._tick(), interval);
  }

  async _tick() {
    if (this._stopped) return;
    // Overlap: let the in-flight tick schedule the next one in `finally`.
    if (this._running) return;
    this._running = true;
    this._tickStartedAt = Date.now();
    try {
      let settings;
      try {
        settings = this.db.getSettings();
      } catch (err) {
        console.error("tick settings read failed; using defaults", err);
        settings = { debounce_fail_count: 2 };
      }
      const debounce = Number(settings.debounce_fail_count ?? 2);
      if (!this.state.paused && !this._suppressProbes) {
        try {
          const gen = this._probeGen;
          const result = await this._runProbe();
          if (
            this._stopped ||
            this.state.paused ||
            this._suppressProbes ||
            gen !== this._probeGen
          ) {
            return;
          }
          const inCooldown = Date.now() < this._suppressCooldownUntil;
          // During cool-down: update live status, apply successes only (no new outages).
          this._applyProbe(result, debounce, true, { successesOnly: inCooldown });
          this._probeCount += 1;
          if (this._probeCount % 60 === 0) {
            try {
              this.db.pruneProbes();
            } catch (err) {
              console.error("probe prune failed", err);
            }
          }
          await this._maybeRefreshAdapter();
          // Fire-and-forget — do not block the probe schedule.
          void this._maybeQualityBurst();
        } catch (err) {
          console.error("probe cycle failed", err);
        }
      }
    } finally {
      this._running = false;
      this._scheduleNext();
    }
  }

  _applyProbe(result, debounceFail = 2, countTowardDebounce = true, { successesOnly = false } = {}) {
    const now = Date.now() / 1000;
    const dnsOk = result.dns_ok == null ? null : !!result.dns_ok;
    const httpOk = result.http_ok == null ? null : !!result.http_ok;
    this.db.insertProbe(
      result.lan_ok,
      result.wan_ok,
      result.latency_ms,
      now,
      dnsOk,
      httpOk
    );

    this.state.lan_ok = result.lan_ok;
    this.state.wan_ok = result.wan_ok;
    this.state.dns_ok = dnsOk;
    this.state.http_ok = httpOk;
    // Lower-layer skip leaves http_cert_days null — keep last days until HTTP runs again
    if (result.http_cert_days != null) {
      this.state.http_cert_days = result.http_cert_days;
    } else if (result.lan_ok && result.wan_ok && dnsOk) {
      this.state.http_cert_days = null;
    }
    this.state.gateway = result.gateway;
    this.state.latency_ms = result.latency_ms;
    this.state.lan_method = result.lan_method;
    this.state.last_probe_at = now;

    if (countTowardDebounce) {
      const hasDns = result.dns_ok != null;
      const hasHttp = result.http_ok != null;
      if (successesOnly) {
        if (result.lan_ok) this._updateLayer("lan", true, true, debounceFail, now);
        if (result.lan_ok && result.wan_ok) {
          this._updateLayer("wan", true, true, debounceFail, now);
        }
        if (hasDns && result.lan_ok && result.wan_ok && dnsOk) {
          this._updateLayer("dns", true, true, debounceFail, now);
        }
        if (hasHttp && result.lan_ok && result.wan_ok && dnsOk && httpOk) {
          this._updateLayer("http", true, true, debounceFail, now);
        }
      } else {
        this._updateLayer("lan", true, !!result.lan_ok, debounceFail, now);
        this._updateLayer("wan", !!result.lan_ok, !!result.wan_ok, debounceFail, now);
        if (hasDns) {
          this._updateLayer(
            "dns",
            !!(result.lan_ok && result.wan_ok),
            !!dnsOk,
            debounceFail,
            now
          );
        }
        if (hasHttp) {
          this._updateLayer(
            "http",
            !!(result.lan_ok && result.wan_ok && dnsOk),
            !!httpOk,
            debounceFail,
            now
          );
        }
      }
      if (this._resumeGraceTicks > 0) this._resumeGraceTicks -= 1;
    }
    this._emit();
  }

  /**
   * Layered outage tracking: only evaluate `ok` when `prerequisite` is true.
   * When prerequisite fails, clear fail streak (do not open; leave open outages alone).
   */
  _updateLayer(type, prerequisite, ok, debounceFail, now) {
    const openKey = this._openKey(type);
    const streakKey = this._streakKey(type);
    if (!prerequisite) {
      this.state[streakKey] = 0;
      return;
    }
    if (ok) {
      this.state[streakKey] = 0;
      if (this.state[openKey] != null) {
        if (this._resumeGraceTicks > 0) {
          // Confirm with a later tick before closing prior-session outages.
          return;
        }
        const id = this.state[openKey];
        const row = this.db._get("SELECT started_at FROM outages WHERE id=?", [id]);
        const snap = buildIncidentSnapshot(this.state, type);
        this.db.closeOutage(id, now, null, { at_close: snap });
        this.state[openKey] = null;
        const durationMs =
          row && row.started_at != null
            ? Math.max(0, Math.floor((now - row.started_at) * 1000))
            : null;
        this._notifyOutage({
          action: "close",
          type,
          id,
          ended_at: now,
          duration_ms: durationMs,
          snapshot: snap,
        });
      }
      return;
    }
    this.state[streakKey] += 1;
    if (this.state[openKey] == null && this.state[streakKey] >= debounceFail) {
      const snap = buildIncidentSnapshot(this.state, type);
      const note = buildAutoOutageNote(this.state, type);
      const id = this.db.openOutage(type, now, note, { at_open: snap });
      this.state[openKey] = id;
      this._maybeAutoTraceroute(type, id);
      this._notifyOutage({ action: "open", type, id, started_at: now, snapshot: snap });
    }
  }
}

module.exports = {
  Monitor,
  OUTAGE_TYPES,
  buildIncidentSnapshot,
  liveAdapterSnapshot,
  buildAutoOutageNote,
  QUALITY_EVERY_N,
  ADAPTER_EVERY_N,
  adapterRefreshEveryN,
  isMonitorStale,
};
