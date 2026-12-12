"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const repoRoot = path.join(__dirname, "..", "..");

describe("UI hardening", () => {
  it("monitors_json textarea allows up to 8000 characters", () => {
    const html = fs.readFileSync(path.join(repoRoot, "web", "index.html"), "utf8");
    assert.match(html, /<textarea[^>]*name="monitors_json"[^>]*maxlength="8000"/);
  });

  it("escapes traceroute hop values in History snapshot rendering", () => {
    const js = fs.readFileSync(path.join(repoRoot, "web", "app.js"), "utf8");
    const blockMatch = js.match(/snap\.traceroute[\s\S]{0,600}/);
    assert.ok(blockMatch);
    const snippet = blockMatch[0];
    assert.ok(snippet.includes("escapeHtml"));
    assert.ok(!/h\.ip[^}]*\+ *"/s.test(snippet) || snippet.includes("escapeHtml(String(h.ip"));
    assert.ok(!/h\.rtt_ms[^}]*\+ *" ms"/s.test(snippet) || snippet.includes("escapeHtml(h.rtt_ms"));
  });

  it("desktop widget fieldset uses named inputs", () => {
    const html = fs.readFileSync(path.join(repoRoot, "web", "index.html"), "utf8");
    assert.match(html, /<legend>Desktop widget<\/legend>/);
    for (const name of [
      "widget_enabled",
      "widget_always_on_top",
      "widget_fill_pct",
      "widget_width",
      "widget_height",
      "widget_mod_speed",
    ]) {
      assert.match(html, new RegExp(`name="${name}"`));
    }
  });

  it("Overview adapter chips use honest wifi tip ids", () => {
    const html = fs.readFileSync(path.join(repoRoot, "web", "index.html"), "utf8");
    for (const id of [
      "adapterLine",
      "adapterSsidChip",
      "adapterRssiChip",
      "adapterSignalChip",
      "adapterBandChip",
      "adapterClientsChip",
      "adapterBssidChip",
      "adapterRateChip",
      "adapterStateChip",
      "adapterRadioChip",
      "adapterAuthChip",
      "adapterCipherChip",
      "wifiVerdictChip",
      "wifiOverview",
      "wifiOverviewEmpty",
      "wifiVerdictEvidence",
    ]) {
      assert.match(html, new RegExp(`id="${id}"`));
    }
    for (const tip of [
      "adapter-ssid",
      "adapter-rssi",
      "adapter-signal",
      "adapter-band",
      "adapter-kind",
      "router-clients",
      "adapter-bssid",
      "adapter-rate",
      "adapter-state",
      "adapter-radio",
      "adapter-auth",
      "adapter-cipher",
      "wifi-verdict",
      "router-ssid",
    ]) {
      assert.match(html, new RegExp(`data-tip="${tip}"`));
    }
    const js = fs.readFileSync(path.join(repoRoot, "web", "app.js"), "utf8");
    assert.match(js, /"adapter-signal-nodbm"/);
    assert.match(js, /never estimated from %/);
    assert.match(js, /"adapter-ethernet"/);
    assert.match(js, /"router-ssid"/);
    assert.match(js, /"router-rssi"/);
    assert.match(js, /"router-clients"/);
    assert.match(js, /"adapter-bssid"/);
    assert.match(js, /"adapter-radio"/);
    assert.match(js, /"wifi-verdict"/);
    assert.match(js, /overview_wifi/);
    assert.match(js, /wifi_verdict/);
    assert.match(js, /wifiVerdictBadgeHtml/);
    assert.match(js, /wifi-verdict-badge/);
    assert.match(js, /unproven without router poll/);
    assert.match(js, /function paintWifiOverview/);
    assert.match(html, /id="wifiOverview"/);
    assert.match(html, /This PC Wi-Fi/);
    assert.match(html, /never estimated from %/);
    const paint = js.slice(js.indexOf("function paintRouterOverviewWifi"), js.indexOf("function paintStatus"));
    assert.ok(paint.includes("finiteOrNull(a.rssi)"));
    assert.ok(paint.includes("paintWifiOverview"));
    assert.ok(!/rssiToPct/.test(paint));
    assert.match(js, /WIFI_ROUTER_SRC = new Set\(\[[^\]]*unifi/);
    assert.match(js, /WIFI_ROUTER_SRC = new Set\(\[[^\]]*omada/);
  });

  it("Scan tab nearby BSS is a snapshot disclaimer, not a survey", () => {
    const html = fs.readFileSync(path.join(repoRoot, "web", "index.html"), "utf8");
    assert.match(html, /id="nearbyWifiRun"/);
    assert.match(html, /not a site survey/);
    const js = fs.readFileSync(path.join(repoRoot, "web", "app.js"), "utf8");
    assert.match(js, /\/api\/lan\/wifi\/nearby/);
    assert.match(js, /escapeHtml\(r\.ssid/);
    assert.match(js, /escapeHtml\(r\.bssid/);
    assert.match(js, /nearbyWifiRun[\s\S]{0,200}disabled/);
    assert.doesNotMatch(js, /rssiToPct/);
  });

  it("stale banner and settings expose restart controls", () => {
    const html = fs.readFileSync(path.join(repoRoot, "web", "index.html"), "utf8");
    assert.match(html, /id="staleRestartMonitor"/);
    assert.match(html, /id="staleRestartApp"/);
    assert.match(html, /id="settingsRestartMonitor"/);
    assert.match(html, /id="settingsRestartApp"/);
    const preload = fs.readFileSync(path.join(repoRoot, "electron", "preload.js"), "utf8");
    assert.match(preload, /restartMonitor/);
    assert.match(preload, /restartApp/);
  });

  it("widget.html is loadFile-safe (no remote script)", () => {
    const html = fs.readFileSync(path.join(repoRoot, "web", "widget.html"), "utf8");
    assert.doesNotMatch(html, /<script[^>]+src=["']https?:/i);
    assert.match(html, /<script[^>]+src="widget\.js"/);
  });

  it("exposes Simple/Advanced mode toggle, two-pane Settings, light theme, pill icons, and actionable empty states", () => {
    const html = fs.readFileSync(path.join(repoRoot, "web", "index.html"), "utf8");
    const css = fs.readFileSync(path.join(repoRoot, "web", "styles.css"), "utf8");
    const js = fs.readFileSync(path.join(repoRoot, "web", "app.js"), "utf8");

    // Simple / Advanced mode
    assert.match(html, /id="uiModeToggle"/);
    assert.match(html, /id="tab-patterns"[^>]*data-advanced-only="true"|data-advanced-only="true"[^>]*id="tab-patterns"/);
    assert.match(html, /id="tab-monitors"[^>]*data-advanced-only="true"|data-advanced-only="true"[^>]*id="tab-monitors"/);
    assert.match(html, /id="connViewTraceroute"[^>]*data-advanced-only="true"/);
    assert.match(css, /\[data-ui-mode="simple"\]\s+\[data-advanced-only="true"\]/);
    assert.match(js, /function applyUiMode/);

    // Two-pane Settings
    assert.match(html, /id="settingsNav"/);
    assert.match(html, /class="settings-layout"/);
    assert.match(html, /data-settings-cat="general"/);
    assert.match(html, /data-settings-cat="probing"/);
    assert.match(html, /data-settings-cat="notifications"/);
    assert.match(css, /\.settings-layout/);
    assert.match(js, /function setSettingsCategory/);

    // Multi-theme system (Dark, Light, Liquid Glass, Rune)
    assert.match(html, /id="uiThemeToggle"/);
    assert.match(html, /id="uiThemeMenu"/);
    assert.match(html, /id="settingsThemeGallery"/);
    assert.match(html, /name="ui_theme"/);
    assert.match(css, /:root\[data-theme="light"\]/);
    assert.match(css, /:root\[data-theme="liquid-glass"\]/);
    assert.match(css, /:root\[data-theme="liquid-glass-light"\]/);
    assert.match(css, /:root\[data-theme="rune-dark"\]/);
    assert.match(css, /:root\[data-theme="rune-light"\]/);
    assert.match(js, /const UI_THEMES =/);
    assert.match(js, /function applyUiTheme/);
    assert.match(js, /function selectAndPersistTheme/);
    const wcss = fs.readFileSync(path.join(repoRoot, "web", "widget.css"), "utf8");
    const wjs = fs.readFileSync(path.join(repoRoot, "web", "widget.js"), "utf8");
    assert.match(wcss, /:root\[data-theme="liquid-glass"\]/);
    assert.match(wcss, /:root\[data-theme="rune-dark"\]/);
    assert.match(wjs, /function applyTheme/);

    // Status pills shape + icon encoding
    assert.match(html, /id="pillLan"[^>]*><span class="pill-icon"/);
    assert.match(js, /const PILL_ICONS =/);
    assert.match(js, /function renderPillContent/);
    assert.match(css, /\.pill-icon/);

    // Actionable empty states
    assert.match(html, /id="traceEmptyRunBtn"/);
    assert.match(html, /data-trigger-click="speedRunBtn"/);
    assert.match(js, /empty-state-actions/);

    // Traceroute sub-view, History hop correlation, ISP evidence report, Heartbeat
    assert.match(html, /id="tracerouteView"/);
    assert.match(html, /id="traceChart"/);
    assert.match(html, /id="historyExportReportBtn"/);
    assert.match(html, /name="heartbeat_url"/);
    assert.match(html, /id="heartbeatTestBtn"/);
    assert.match(js, /function refreshTraceroutePanel/);
    assert.match(js, /h\.avg_ms/);
    assert.match(js, /h\.min_ms/);
    assert.match(js, /h\.max_ms/);
    assert.match(js, /h\.last_ms/);
    assert.match(js, /visibleTabs/);
    assert.match(js, /hop-corr-badge/);
  });
});
