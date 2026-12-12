"use strict";

function csvEscape(value) {
  if (value == null) return "";
  const s = String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function fmtIso(ts) {
  if (ts == null) return "";
  return new Date(Number(ts) * 1000).toISOString();
}

function fmtDuration(ms) {
  if (ms == null || Number.isNaN(Number(ms))) return "";
  const s = Math.floor(Number(ms) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return `${m}m ${rs}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h ${rm}m`;
}

function uptimePct(downtimePct) {
  const d = Number(downtimePct) || 0;
  return Math.round((100 - d) * 1000) / 1000;
}

function outagesToCsv(outages, { now = Date.now() / 1000 } = {}) {
  const header = [
    "id",
    "type",
    "started_at",
    "ended_at",
    "duration_ms",
    "duration",
    "notes",
    "open",
  ];
  const lines = [header.join(",")];
  for (const o of outages || []) {
    const open = o.ended_at == null;
    const dur =
      o.duration_ms != null
        ? o.duration_ms
        : Math.max(0, Math.floor((now - o.started_at) * 1000));
    lines.push(
      [
        o.id,
        o.type,
        fmtIso(o.started_at),
        open ? "" : fmtIso(o.ended_at),
        dur,
        fmtDuration(dur),
        o.notes || "",
        open ? "1" : "0",
      ]
        .map(csvEscape)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

function speedTestsToCsv(tests) {
  const header = [
    "id",
    "tested_at",
    "download_mbps",
    "upload_mbps",
    "ping_ms",
    "jitter_ms",
    "packet_loss",
    "isp",
    "server_name",
    "server_location",
    "result_url",
  ];
  const lines = [header.join(",")];
  for (const t of tests || []) {
    lines.push(
      [
        t.id,
        fmtIso(t.tested_at),
        t.download_mbps,
        t.upload_mbps,
        t.ping_ms,
        t.jitter_ms,
        t.packet_loss,
        t.isp,
        t.server_name,
        t.server_location,
        t.result_url,
      ]
        .map(csvEscape)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

function buildEvidenceCsv({ outages = [], speedTests = [], now = Date.now() / 1000 } = {}) {
  return (
    "# outages\r\n" +
    outagesToCsv(outages, { now }) +
    "\r\n# speed_tests\r\n" +
    speedTestsToCsv(speedTests)
  );
}

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function windowRow(name, win) {
  const all = win?.all || {};
  const bits = ["lan", "wan", "dns", "http"]
    .map((k) => {
      const w = win?.[k] || {};
      return `${k.toUpperCase()}: ${w.count || 0} · ${fmtDuration(w.downtime_ms || 0)}`;
    })
    .join(" · ");
  return `<tr>
    <td>${escHtml(name)}</td>
    <td>${uptimePct(all.downtime_pct)}%</td>
    <td>${fmtDuration(all.downtime_ms || 0)}</td>
    <td>${all.count || 0}</td>
    <td class="muted">${escHtml(bits)}</td>
  </tr>`;
}

function buildHtmlReport({
  summary,
  outages = [],
  speedTests = [],
  tracerouteHops = [],
  tracerouteTarget = null,
  systemLogGaps = [],
  fromTs = null,
  toTs = null,
  generatedAt = new Date(),
  now = Date.now() / 1000,
} = {}) {
  const sum = summary || { windows: {}, longest: [], provider: null };
  const provider = sum.provider;
  const longest = (sum.longest || []).slice(0, 8);
  const recent = (outages || []).slice(0, 200);
  const windows = sum.windows || {};
  const speeds = (speedTests || []).slice(0, 100);
  const gaps = (systemLogGaps || []).slice(0, 100);

  // Aggregate per-hop traceroute rows if provided (supports either raw rows or pre-summarized hops)
  let hopSummary = [];
  if (Array.isArray(tracerouteHops) && tracerouteHops.length > 0) {
    if (tracerouteHops[0] && typeof tracerouteHops[0].loss_pct === "number") {
      hopSummary = tracerouteHops;
    } else {
      const byHop = new Map();
      for (const r of tracerouteHops) {
        if (!r || typeof r !== "object") continue;
        const hop = Math.trunc(Number(r.hop));
        if (!Number.isFinite(hop) || hop < 1) continue;
        let e = byHop.get(hop);
        if (!e) {
          e = { hop, ip: null, samples: 0, timeouts: 0, rtts: [] };
          byHop.set(hop, e);
        }
        e.samples += 1;
        if (r.timeout) e.timeouts += 1;
        if (r.ip && !e.ip) e.ip = String(r.ip);
        if (r.rtt_ms != null && Number.isFinite(Number(r.rtt_ms))) e.rtts.push(Number(r.rtt_ms));
      }
      hopSummary = [...byHop.values()]
        .sort((a, b) => a.hop - b.hop)
        .map((e) => ({
          hop: e.hop,
          ip: e.ip,
          samples: e.samples,
          timeouts: e.timeouts,
          loss_pct: e.samples ? Math.round((e.timeouts / e.samples) * 1000) / 10 : 0,
          avg_ms: e.rtts.length ? Math.round((e.rtts.reduce((s, n) => s + n, 0) / e.rtts.length) * 10) / 10 : null,
          min_ms: e.rtts.length ? Math.round(Math.min(...e.rtts) * 10) / 10 : null,
          max_ms: e.rtts.length ? Math.round(Math.max(...e.rtts) * 10) / 10 : null,
        }));
    }
  }

  const rangeLabel =
    fromTs != null && toTs != null
      ? `${fmtIso(fromTs)} to ${fmtIso(toTs)}`
      : fromTs != null
        ? `From ${fmtIso(fromTs)}`
        : "Last 30 days";

  const outageRows = recent
    .map((o) => {
      const open = o.ended_at == null;
      const dur =
        o.duration_ms != null
          ? o.duration_ms
          : Math.max(0, Math.floor((now - o.started_at) * 1000));
      const hopNote =
        o.hop_correlation && o.hop_correlation.matched
          ? ` [${o.hop_correlation.summary}]`
          : "";
      return `<tr>
        <td class="type-${escHtml(o.type)}">${escHtml(String(o.type || "").toUpperCase())}</td>
        <td>${escHtml(fmtIso(o.started_at))}</td>
        <td>${open ? "ongoing" : escHtml(fmtIso(o.ended_at))}</td>
        <td>${escHtml(fmtDuration(dur))}${open ? "..." : ""}</td>
        <td>${escHtml((o.notes || "") + hopNote)}</td>
      </tr>`;
    })
    .join("");

  const speedRows = speeds
    .map(
      (t) => `<tr>
        <td>${escHtml(fmtIso(t.tested_at))}</td>
        <td>${t.download_mbps != null ? escHtml(Number(t.download_mbps).toFixed(1)) : "-"}</td>
        <td>${t.upload_mbps != null ? escHtml(Number(t.upload_mbps).toFixed(1)) : "-"}</td>
        <td>${t.ping_ms != null ? escHtml(Number(t.ping_ms).toFixed(1)) : "-"}</td>
        <td>${t.packet_loss != null ? escHtml(Number(t.packet_loss).toFixed(1)) + "%" : "-"}</td>
        <td>${escHtml([t.isp, t.server_name].filter(Boolean).join(" / ") || "-")}</td>
      </tr>`
    )
    .join("");

  const hopRowsHtml = hopSummary
    .map(
      (h) => `<tr>
        <td>${escHtml(h.hop)}</td>
        <td>${escHtml(h.ip || "*")}</td>
        <td>${escHtml(h.samples)}</td>
        <td>${escHtml(h.loss_pct)}%</td>
        <td>${h.avg_ms != null ? escHtml(h.avg_ms) + " ms" : "-"}</td>
        <td>${h.min_ms != null && h.max_ms != null ? escHtml(`${h.min_ms} / ${h.max_ms} ms`) : "-"}</td>
      </tr>`
    )
    .join("");

  const gapRowsHtml = gaps
    .map((g) => {
      const dur =
        g.duration_ms != null
          ? g.duration_ms
          : g.started_at != null && g.ended_at != null
            ? Math.max(0, Math.floor((Number(g.ended_at) - Number(g.started_at)) * 1000))
            : null;
      return `<tr>
        <td>${escHtml(fmtIso(g.started_at))}</td>
        <td>${g.ended_at != null ? escHtml(fmtIso(g.ended_at)) : "ongoing"}</td>
        <td>${dur != null ? escHtml(fmtDuration(dur)) : "-"}</td>
        <td>${escHtml(g.reason || g.kind || g.source || "OS disconnect")}</td>
      </tr>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Internet Downtime Tracker - ISP Evidence Report</title>
  <style>
    :root { color-scheme: light dark; --bg:#0f1419; --fg:#e7eef6; --muted:#8b9bb0; --border:#2c3a4a; --elev:#1a222c; --accent:#4ea1ff;
      --lan:#f07178; --wan:#e6b450; --dns:#5b9fd4; --http:#3ecf8e; }
    @media (prefers-color-scheme: light) {
      :root { --bg:#f4f7fb; --fg:#15202b; --muted:#5a6b7d; --border:#d0d8e2; --elev:#fff; --accent:#1b6ec2; }
    }
    body { font-family: "Segoe UI", system-ui, sans-serif; margin: 0; padding: 1.5rem; background: var(--bg); color: var(--fg); line-height: 1.45; }
    .header-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; margin-bottom: 1rem; }
    h1 { font-size: 1.4rem; margin: 0 0 0.25rem; }
    h2 { font-size: 1rem; margin: 0 0 0.65rem; }
    .muted { color: var(--muted); font-size: 0.88rem; }
    .print-btn { background: var(--accent); color: #fff; border: 0; border-radius: 6px; padding: 0.5rem 0.9rem; font-size: 0.88rem; font-weight: 600; cursor: pointer; }
    .card { background: var(--elev); border: 1px solid var(--border); border-radius: 6px; padding: 1rem; margin-bottom: 1rem; page-break-inside: avoid; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 0.88rem; }
    th, td { text-align: left; padding: 0.45rem 0.55rem; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; }
    .type-lan { color: var(--lan); font-weight: 650; }
    .type-wan { color: var(--wan); font-weight: 650; }
    .type-dns { color: var(--dns); font-weight: 650; }
    .type-http { color: var(--http); font-weight: 650; }
    @media print {
      body { background: #fff; color: #111; padding: 0.5rem; }
      .card { background: #fff; border-color: #ccc; }
      .print-btn { display: none; }
      th, td { border-bottom-color: #ddd; }
    }
  </style>
</head>
<body>
  <div class="header-row">
    <div>
      <h1>Internet Downtime Tracker: ISP Evidence Report</h1>
      <p class="muted">Date range: ${escHtml(rangeLabel)} | Generated ${escHtml(generatedAt.toISOString())}. Local monitoring only while the app is running.</p>
    </div>
    <button type="button" class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  </div>

  <div class="card">
    <h2>Provider</h2>
    ${
      provider
        ? `<p><strong>${escHtml(provider.isp || "Unknown ISP")}</strong><br/>
           <span class="muted">${escHtml(
             [provider.server_name, provider.server_location].filter(Boolean).join(" / ") || "-"
           )}</span>
           ${provider.ping_ms != null ? `<br/>Ping ${escHtml(Number(provider.ping_ms).toFixed(1))} ms` : ""}
           </p>`
        : `<p class="muted">No speed test on file yet.</p>`
    }
  </div>

  <div class="card">
    <h2>Uptime summary</h2>
    <table>
      <thead><tr><th>Window</th><th>Uptime</th><th>Downtime</th><th>Events</th><th>By domain</th></tr></thead>
      <tbody>
        ${windowRow("24h", windows["24h"])}
        ${windowRow("7d", windows["7d"])}
        ${windowRow("30d", windows["30d"])}
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>Longest outages (30d)</h2>
    <table>
      <thead><tr><th>Type</th><th>Started</th><th>Duration</th><th>Notes</th></tr></thead>
      <tbody>
        ${
          longest
            .map((o) => {
              const dur =
                o.duration_ms != null
                  ? o.duration_ms
                  : Math.max(0, Math.floor((now - o.started_at) * 1000));
              return `<tr>
                <td class="type-${escHtml(o.type)}">${escHtml(String(o.type || "").toUpperCase())}</td>
                <td>${escHtml(fmtIso(o.started_at))}</td>
                <td>${escHtml(fmtDuration(dur))}</td>
                <td>${escHtml(o.notes || "")}</td>
              </tr>`;
            })
            .join("") || `<tr><td colspan="4" class="muted">None</td></tr>`
        }
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>Outage history (${recent.length})</h2>
    <table>
      <thead><tr><th>Type</th><th>Started</th><th>Ended</th><th>Duration</th><th>Notes</th></tr></thead>
      <tbody>
        ${outageRows || `<tr><td colspan="5" class="muted">None in selected range</td></tr>`}
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>Per-hop traceroute summary${tracerouteTarget ? ` (${escHtml(tracerouteTarget)})` : ""}</h2>
    <table>
      <thead><tr><th>Hop</th><th>IP</th><th>Samples</th><th>Loss</th><th>Avg RTT</th><th>Min / Max</th></tr></thead>
      <tbody>
        ${hopRowsHtml || `<tr><td colspan="6" class="muted">No traceroute history in selected range</td></tr>`}
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>Speed tests (${speeds.length})</h2>
    <table>
      <thead><tr><th>Tested</th><th>Down (Mbps)</th><th>Up (Mbps)</th><th>Ping (ms)</th><th>Loss</th><th>ISP / Server</th></tr></thead>
      <tbody>
        ${speedRows || `<tr><td colspan="6" class="muted">No speed tests in selected range</td></tr>`}
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>System-log gaps (${gaps.length}, OS-inferred)</h2>
    <table>
      <thead><tr><th>Started</th><th>Ended</th><th>Duration</th><th>Reason / Source</th></tr></thead>
      <tbody>
        ${gapRowsHtml || `<tr><td colspan="4" class="muted">No OS-inferred disconnect gaps in selected range</td></tr>`}
      </tbody>
    </table>
  </div>

  <p class="muted">Use Print / Save as PDF above (or browser Print -> Save as PDF) to create a shareable ISP evidence PDF.</p>
</body>
</html>`;
}

function buildIspEvidenceReport(opts = {}) {
  return buildHtmlReport(opts);
}

function lanDevicesToCsv(devices) {
  const header = [
    "mac",
    "ip",
    "vendor",
    "alias",
    "notes",
    "first_seen",
    "last_seen",
    "online",
    "source",
    "gateway",
  ];
  const lines = [header.join(",")];
  for (const d of devices || []) {
    lines.push(
      [
        d.mac,
        d.ip,
        d.vendor,
        d.alias,
        d.notes,
        d.first_seen,
        d.last_seen,
        d.online ? 1 : 0,
        d.source,
        d.gateway ? 1 : 0,
      ]
        .map(csvEscape)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

function lanDevicesToJson(devices) {
  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      count: (devices || []).length,
      disclaimer: "Passive/active LAN inventory export — not a complete network map.",
      devices: devices || [],
    },
    null,
    2
  );
}

module.exports = {
  csvEscape,
  outagesToCsv,
  speedTestsToCsv,
  buildEvidenceCsv,
  buildHtmlReport,
  buildIspEvidenceReport,
  fmtDuration,
  uptimePct,
  lanDevicesToCsv,
  lanDevicesToJson,
};
