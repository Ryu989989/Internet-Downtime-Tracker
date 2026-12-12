/* Internet Downtime Tracker dashboard */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const cssVar = (name, fallback) => {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch {
    return fallback;
  }
};

const chartTheme = {
  color: () => cssVar("--muted", "#9aabba"),
  border: () => cssVar("--border", "#2c3a4a"),
  grid: "rgba(44, 58, 74, 0.5)",
  tooltipBg: cssVar("--tooltip-bg", "#101923"),
  tooltipBorder: cssVar("--border", "#2c3a4a"),
  domain: {
    lan: "rgba(240, 113, 120, 0.55)",
    wan: "rgba(230, 180, 80, 0.55)",
    dns: "rgba(91, 159, 212, 0.6)",
    http: "rgba(62, 207, 142, 0.55)",
    latency: "rgba(91, 159, 212, 0.9)",
    down: "rgba(62, 207, 142, 0.9)",
    up: "rgba(91, 159, 212, 0.9)",
  },
};

function applyChartDefaults() {
  Chart.defaults.color = chartTheme.color();
  Chart.defaults.borderColor = chartTheme.border();
  Chart.defaults.font.family = '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  Chart.defaults.devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);
  Chart.defaults.animation = false;
  Chart.defaults.transitions = { active: { animation: { duration: 0 } } };
  Chart.defaults.plugins.tooltip.backgroundColor = chartTheme.tooltipBg;
  Chart.defaults.plugins.tooltip.borderColor = chartTheme.tooltipBorder;
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.titleColor = cssVar("--text", "#edf3f8");
  Chart.defaults.plugins.tooltip.bodyColor = cssVar("--muted", "#9aabba");
  Chart.defaults.plugins.tooltip.padding = 10;
  Chart.defaults.plugins.tooltip.cornerRadius = 6;
  Chart.defaults.plugins.tooltip.displayColors = false;
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

applyChartDefaults();

const LAYER_TIPS = {
  lan: { name: "LAN", meaning: "Router or gateway unreachable. This is a local network issue." },
  wan: { name: "WAN", meaning: "Public internet path failed while LAN is up (ISP/upstream)." },
  dns: { name: "DNS", meaning: "Name resolution failed while LAN+WAN are up. Checked only when lower layers are up." },
  http: { name: "HTTP", meaning: "Web connectivity failed while LAN+WAN+DNS are up (captive portal / HTTP path)." },
  "speed-down": {
    name: "Download",
    meaning: "Last Ookla test download throughput (Mbps), or how fast data arrives from the internet.",
  },
  "speed-up": {
    name: "Upload",
    meaning: "Last Ookla test upload throughput (Mbps), or how fast you can send data upstream.",
  },
  "speed-ping": {
    name: "Ping",
    meaning: "Round-trip latency to the test server (ms). Jitter is how much that latency varies.",
  },
  "speed-loss": {
    name: "Packet loss",
    meaning:
      "Share of test packets that never arrived. Healthy home broadband is usually under 1% (ideally ~0%). Around 1-2% can cause lag or glitches; above ~2-5% is often noticeable on calls and games.",
  },
  "conn-proto": {
    name: "Protocol",
    meaning: "TCP or UDP for this endpoint.",
  },
  "conn-process": {
    name: "Process",
    meaning:
      "Executable that owns the socket. \"?\" means the name could not be resolved (other users or protected system processes often need Run as administrator).",
  },
  "conn-pid": {
    name: "PID",
    meaning: "Windows process ID that owns this connection (OwningProcess).",
  },
  "conn-local": {
    name: "Local",
    meaning: "Local IP address and port on this machine.",
  },
  "conn-remote": {
    name: "Remote",
    meaning: "Remote peer address and port. UDP endpoints show \"-\" (no remote).",
  },
  "conn-state": {
    name: "State",
    meaning: "TCP state (e.g. Established, Listen, TimeWait). UDP endpoints are shown as Listen.",
  },
  "conn-adapter-mbps": {
    name: "Adapter throughput",
    meaning:
      "NIC counter bytes (↓ received / ↑ sent) plus Mbps from consecutive snapshots. First sample (or after refresh) shows bytes with “since last refresh” — no rate yet.",
  },
};

Object.assign(LAYER_TIPS, {
  "http-cert": { name: "TLS cert", meaning: "Days until the HTTPS peer cert expires. N/A (HTTP URL) when the probe URL is http:// — never shown as 0." },
  "hero-open": { name: "Open outages", meaning: "Outages still open right now." },
  "hero-gw": { name: "Gateway", meaning: "Default gateway used for the LAN probe." },
  "hero-latency": { name: "Latency", meaning: "Combined probe latency_ms (not per-layer RTT)." },
  "quality-loss": { name: "Loss", meaning: "Rolling ping-burst loss %. Burst never opens outages." },
  "quality-jitter": { name: "Jitter", meaning: "Rolling ping-burst jitter (ms)." },
  "quality-avg": { name: "Avg", meaning: "Rolling ping-burst average RTT (ms)." },
  "quality-last": { name: "Last", meaning: "Last burst sample (ms). Same combined latency family — not a per-layer RTT." },
  "quality-degraded": { name: "Degraded", meaning: "Quality burst exceeded a configured threshold (loss/latency/jitter) for consecutive samples. Not a full outage." },
  "set-speedtest-interval": { name: "Auto speed test", meaning: "Minutes between scheduled Ookla speed tests. 0 disables automatic runs; manual Run test still works." },
  "set-auto-traceroute": { name: "Auto traceroute", meaning: "Capture a public traceroute to the first WAN target when a WAN or DNS outage opens." },
  "set-degradation-loss": { name: "Loss threshold", meaning: "Rolling burst loss % that triggers Degraded. 0 disables." },
  "set-degradation-latency": { name: "Latency threshold", meaning: "Rolling burst average RTT (ms) that triggers Degraded. 0 disables." },
  "set-degradation-jitter": { name: "Jitter threshold", meaning: "Rolling burst jitter (ms) that triggers Degraded. 0 disables." },
  "provider-ping": { name: "Provider ping", meaning: "Last Ookla server ping (ms)." },
  "provider-when": { name: "Measured", meaning: "When the last speed test recorded this ISP/server." },
  "stat-streak": { name: "Uptime streak", meaning: "Time since last recovery, or In outage." },
  "stat-24h": { name: "24h downtime", meaning: "Outage overlap in the last 24 hours (not probe retention)." },
  "stat-7d": { name: "7d downtime", meaning: "Outage overlap in the last 7 days." },
  "stat-30d": { name: "Observed downtime", meaning: "windows['30d'] outage overlap %. Label is 30d only if observed ≥ 30d; otherwise actual days. Sparkline stays 24h / probe_retention_days — never relabeled 30d." },
  "stat-events": { name: "Events (7d)", meaning: "Outage count in the last 7 days, split by domain." },
  "hist-type": { name: "Type", meaning: "Failure domain: LAN, WAN, DNS, or HTTP." },
  "hist-started": { name: "Started", meaning: "When this outage opened." },
  "hist-ended": { name: "Ended", meaning: "When it closed, or ongoing." },
  "hist-duration": { name: "Duration", meaning: "Open length (live if still open)." },
  "hist-notes": { name: "Notes", meaning: "Your note. History/Patterns save on Enter or blur." },
  "log-started": { name: "Started", meaning: "OS-inferred gap start (Event Log), not a live probe." },
  "log-ended": { name: "Ended", meaning: "Gap end, or ongoing." },
  "log-duration": { name: "Duration", meaning: "Logged gap length." },
  "log-source": { name: "Source", meaning: "Windows Event Log channel/provider used to infer this gap." },
  "log-reason": { name: "Reason", meaning: "OS-logged reason. Sleep/hibernate/NIC flaps may appear or be missing." },
  "dev-status": { name: "Status", meaning: "Online from last ARP/neighbor sighting — not a full Fing presence timeline." },
  "dev-ip": { name: "IP", meaning: "IPv4 from the neighbor cache." },
  "dev-host": { name: "Hostname", meaning: "PTR, NetBIOS (NBT), alias, or none. Source labeled in the cell tip." },
  "dev-mac": { name: "MAC", meaning: "Hardware address from ARP/neighbor." },
  "dev-vendor": { name: "Vendor", meaning: "OUI vendor lookup." },
  "dev-cat": { name: "Category", meaning: "Heuristic from OUI/vendor: router, phone, pc, iot, or unknown." },
  "dev-wifi": {
    name: "Wi-Fi",
    meaning: "Band plus RSSI dBm or signal %. Ethernet if the router reports wired. Em dash if no RF sample. Click the row for 24h history.",
  },
  "dev-alias": { name: "Alias", meaning: "Local label you set. Saved on this machine." },
  "dev-actions": { name: "Actions", meaning: "WOL, router notify, scan, connections filter, ping, traceroute, Block/Allow when router writes are on." },
  "conn-service": { name: "Service", meaning: "Windows service owning this process (cached Win32_Service). Empty if none." },
  "conn-resolve": { name: "Resolve DNS", meaning: "Reverse-DNS remotes (cached, capped). Off by default. No GeoIP. No sent/recv counters." },
  "usage-app": { name: "App", meaning: "Display name / exe. Needs the elevated Usage helper." },
  "usage-down": { name: "↓ Mbps", meaning: "Live inbound rate from the helper." },
  "usage-up": { name: "↑ Mbps", meaning: "Live outbound rate from the helper." },
  "usage-sin": { name: "Session in", meaning: "Bytes in since helper session start (or last refresh if origin not stored)." },
  "usage-sout": { name: "Session out", meaning: "Bytes out since helper session start (or last refresh if origin not stored)." },
  "usage-ignore": { name: "Ignore", meaning: "Hide this app from live totals." },
  "usage-block": { name: "Block", meaning: "Firewall block by exe. Requires Network control in Settings." },
  "sniff-time": { name: "Time", meaning: "When this open/close delta was recorded." },
  "sniff-event": { name: "Event", meaning: "Connection-flow metadata (not Npcap/raw packets)." },
  "sniff-proto": { name: "Proto", meaning: "TCP or UDP for this flow." },
  "sniff-src": { name: "Src", meaning: "Source address:port." },
  "sniff-dst": { name: "Dst", meaning: "Destination address:port." },
  "sniff-proc": { name: "Process", meaning: "Owning process if known. \"?\" may need elevation." },
  "scan-port": { name: "Port", meaning: "Open port on the scanned private IP." },
  "scan-banner": { name: "Banner", meaning: "Short banner/service string if any." },
  "scan-cve": { name: "CVE", meaning: "Advisory/stale CVE hits for this port — not a live feed." },
  "nearby-ssid": { name: "SSID", meaning: "Advertised network name from a point-in-time scan. Hidden SSIDs may be missing." },
  "nearby-bssid": { name: "BSSID", meaning: "Access point radio MAC seen in this snapshot." },
  "nearby-ch": { name: "Channel", meaning: "Primary channel reported by the OS scan." },
  "nearby-signal": { name: "Signal", meaning: "OS scan quality. Windows is percent; Linux iw is dBm. Never converted." },
  "nearby-sec": { name: "Security", meaning: "Auth/cipher flags from the snapshot. Not a pentest." },
  "speed-when": { name: "When", meaning: "When this Ookla test finished." },
  "speed-jitter-col": { name: "Jitter", meaning: "RTT variation (ms) on that test." },
  "speed-server": { name: "Server", meaning: "Ookla server name and location." },
  "speed-link": { name: "Link", meaning: "Public result URL from the CLI, if provided." },
  "topo-gw": { name: "Gateway", meaning: "Default gateway / layout root." },
  "topo-nb": { name: "Neighbor", meaning: "ARP/neighbor star — not a claimed switch fabric." },
  "topo-snmp": { name: "SNMP", meaning: "SNMP/LLDP node when topology walk is enabled." },
  "topo-sel": { name: "Selected", meaning: "Click node ↔ row. Selected node gets a short label; others stay hover-only." },
  "topo-ip": { name: "IP", meaning: "Node address used for layout and LLDP mapping." },
  "topo-name": { name: "Name", meaning: "sysName, hostname, or label. LLDP edges map sysName/IP to node ids." },
  "topo-src": { name: "Source", meaning: "neighbor (ARP star) or snmp/LLDP. Neighbor mode does not invent a switch fabric." },
  "topo-conns": { name: "Conns", meaning: "Live connection count for this node when Connections data is present." },
  "set-connections": { name: "Connections", meaning: "Works unelevated. \"?\" names = other users / protected processes. No per-connection sent/recv." },
  "set-resolve-dns": { name: "Resolve DNS", meaning: "Optional reverse-DNS (cached, N lookups/snapshot). Default off. Does not need admin." },
  "set-usage": { name: "Usage helper", meaning: "Separate elevated .NET helper via UAC. No per-app bytes until approved." },
  "set-net-control": { name: "Network control", meaning: "Firewall block/unblock by exe path. Off until enabled." },
  "set-lan-devices": { name: "Devices", meaning: "ARP neighbor cache — not a complete LAN map. Hostnames via PTR/NBT after snapshot, labeled by source." },
  "set-lan-toast": { name: "New device toast", meaning: "Tray toast when a new MAC appears in the neighbor cache." },
  "set-snmp": { name: "SNMP", meaning: "SNMPv2c community to seed IPs. Unpolled LLDP targets stay stubs." },
  "set-sniffer": { name: "Sniffer", meaning: "Connection-flow metadata from snapshots — not Npcap. Stops on tab leave unless Always-on." },
  "set-sniffer-always": { name: "Always-on sniffer", meaning: "Keeps metadata capture after leaving the tab (tray). Metadata only." },
  "set-lan-discover": { name: "Active discovery", meaning: "Gated subnet probes; private IPs only. Not on the monitor tick." },
  "set-router-auto": { name: "Router auto-notify", meaning: "POST webhook on new unknown device. You own the URL." },
  "set-prom": { name: "Prometheus", meaning: "127.0.0.1:9108 only — never 0.0.0.0." },
  "set-http-api": { name: "HTTP API", meaning: "127.0.0.1:9109 + token. Never public bind." },
  "set-auto-block": { name: "Auto-block", meaning: "Needs Network control + Usage helper. Blocks by exe when a cap is hit." },
  "adapter-kind": { name: "Adapter", meaning: "Active NIC this PC is using, from the OS." },
  "adapter-wifi": { name: "Wi-Fi", meaning: "Wi-Fi NIC this PC is using (OS). SSID and RSSI are from this radio, not the router client list." },
  "adapter-ethernet": { name: "Ethernet", meaning: "Wired NIC this PC is using (OS). Network Wi-Fi below is from the router poll when enabled — not this radio." },
  "adapter-ssid": { name: "SSID", meaning: "Network name this PC is associated with (this radio). Not the router’s client list." },
  "adapter-rssi": {
    name: "RSSI",
    meaning: "Received signal in dBm. More negative is weaker. Typical: -30 excellent, -70 usable, -80 poor.",
  },
  "adapter-signal": {
    name: "Signal",
    meaning: "OS-reported signal quality (%). Independent of dBm — not converted from RSSI.",
  },
  "adapter-signal-nodbm": {
    name: "Signal",
    meaning: "OS-reported signal quality (%). dBm (RSSI) is unavailable on this OS/path (Windows netsh often has % only) — never estimated from %.",
  },
  "adapter-band": { name: "Band", meaning: "Radio band and channel from this PC’s Wi-Fi association." },
  "adapter-bssid": {
    name: "BSSID",
    meaning: "Access point MAC this radio is associated with. A BSSID change with the same SSID is a roam, not necessarily a drop.",
  },
  "adapter-rate": {
    name: "Rate",
    meaning: "Negotiated TX/RX PHY rate (Mbps) from this PC’s Wi-Fi association. Not internet throughput.",
  },
  "adapter-state": {
    name: "Assoc",
    meaning: "802.11 association state from the OS (connected/disconnected). Independent of LAN/WAN probes.",
  },
  "adapter-radio": {
    name: "Radio",
    meaning: "PHY/radio type from this PC’s association (for example 802.11ax). Not a site survey.",
  },
  "adapter-auth": {
    name: "Auth",
    meaning: "Authentication suite reported by the OS for this association (for example WPA2-Personal).",
  },
  "adapter-cipher": {
    name: "Cipher",
    meaning: "Pairwise cipher reported by the OS for this association. Not the Wi-Fi password.",
  },
  "wifi-verdict": {
    name: "Drop",
    meaning:
      "Why a LAN drop looks local vs ISP. this PC Wi-Fi needs a WLAN disconnect/roam plus router WAN up or other devices still online. Unknown: ISP-up is unproven without router poll or other devices staying online. Not an outage type. Sleep overlaps are labeled sleep, not Wi-Fi faults.",
  },
  "router-ssid": {
    name: "Router Wi-Fi",
    meaning: "SSID from the router API (latest poll) — most common among online Wi-Fi clients. Not this PC’s radio.",
  },
  "router-rssi": {
    name: "This PC RSSI",
    meaning: "This PC’s RSSI as seen by the AP (router client list). Not this NIC. dBm only — never estimated from %.",
  },
  "router-signal": {
    name: "Signal",
    meaning: "AP-reported signal quality (%) for this PC. Independent of dBm — never estimated from %.",
  },
  "router-signal-nodbm": {
    name: "Signal",
    meaning: "AP-reported signal quality (%) for this PC. dBm is unavailable from the router for this client — never estimated from %.",
  },
  "router-band": { name: "Band", meaning: "Radio band for this PC as reported by the AP (router poll)." },
  "router-clients": {
    name: "Clients",
    meaning: "This PC is on Ethernet. Count and RSSI are online AP Wi-Fi clients from the router poll — not this radio.",
  },
});

let sparkChart, hourChart, dowChart, latencyChart, speedTrendChart, usageTrendChart, deviceWifiChart;
let speedRunning = false;
let connAutoRefreshTimer = null;
let connView = "devices";
let sniffPollTimer = null;
let topoCam = { k: 1, x: 0, y: 0 };
let topoSelectedKey = null;
let topoPositions = [];
let lastUsageLiveApps = [];
let chartEnterDone = { spark: false, latency: false, hour: false, dow: false, speed: false };
const HISTORY_ROW_LIMIT = 100;
let chartTipAnchor = null;
let chartTipScrollWired = false;

function fmtDuration(ms) {
  if (ms == null || Number.isNaN(ms)) return "-";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return `${m}m ${rs}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 48) return `${h}h ${rm}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

function fmtTs(ts) {
  if (ts == null) return "-";
  const d = new Date(ts * 1000);
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatHttpCertDays(certDays, url) {
  let protocol = null;
  if (url) {
    try {
      protocol = new URL(String(url)).protocol;
    } catch {
      protocol = null;
    }
  }
  if (protocol === "http:") return "N/A (HTTP URL)";
  if (certDays == null || !Number.isFinite(Number(certDays))) return "N/A";
  return String(Math.trunc(Number(certDays)));
}

function toLocalInputValue(ts) {
  const d = new Date(ts * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToTs(value) {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t / 1000;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeOutageType(type) {
  const t = String(type || "").toLowerCase();
  return t === "lan" || t === "wan" || t === "dns" || t === "http" ? t : "lan";
}

/** https-only for href / target=_blank result links. */
function safeHttpsUrl(url) {
  if (url == null || typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function fmtMbps(n) {
  if (n == null || Number.isNaN(Number(n))) return "-";
  return Number(n).toFixed(1);
}

function fmtBytes(n) {
  const b = Number(n);
  if (!Number.isFinite(b)) return "-";
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function fmtMs(n) {
  if (n == null || Number.isNaN(Number(n))) return "-";
  return `${Number(n).toFixed(1)} ms`;
}

async function api(path, opts) {
  if (window.idt) {
    if (path === "/api/status") return window.idt.getStatus();
    if (path === "/api/summary") return window.idt.getSummary();
    if (path === "/api/settings") {
      if (opts && opts.method === "POST") {
        const body = opts.body ? JSON.parse(opts.body) : {};
        return window.idt.updateSettings(body);
      }
      return window.idt.getSettings();
    }
    if (path === "/api/outages/notes") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.updateOutageNotes(body.id, body.notes);
    }
    if (path.startsWith("/api/outages")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("from")) params.from = q.get("from");
      if (q.get("to")) params.to = q.get("to");
      if (q.get("type")) params.type = q.get("type");
      if (q.get("min_ms")) params.min_ms = q.get("min_ms");
      if (q.get("sort")) params.sort = q.get("sort");
      if (q.get("dir")) params.dir = q.get("dir");
      if (q.get("limit")) params.limit = q.get("limit");
      return window.idt.getOutages(params);
    }
    if (path.startsWith("/api/system-logs")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("from")) params.from = q.get("from");
      if (q.get("to")) params.to = q.get("to");
      if (q.get("min_ms")) params.min_ms = q.get("min_ms");
      if (q.get("limit")) params.limit = q.get("limit");
      if (path.startsWith("/api/system-logs/scan") || q.get("refresh") === "1") {
        return window.idt.scanSystemLogs(params);
      }
      return window.idt.getSystemLogs(params);
    }
    if (path === "/api/monitors/status") return window.idt.monitorsStatus();
    if (path === "/api/speedtest/status") return window.idt.speedtestStatus();
    if (path.startsWith("/api/speedtest/history")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("limit")) params.limit = q.get("limit");
      return window.idt.speedtestHistory(params);
    }
    if (path === "/api/speedtest/run") return window.idt.speedtestRun();
    if (path === "/api/speedtest/cancel") return window.idt.speedtestCancel();
    if (path === "/api/speedtest/install") return window.idt.speedtestInstall();
    if (path.startsWith("/api/connections/snapshot")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("establishedOnly") === "1" || q.get("established_only") === "1") {
        params.establishedOnly = true;
      }
      return window.idt.connectionsSnapshot(params);
    }
    if (path === "/api/usage/status") return window.idt.usageStatus();
    if (path === "/api/usage/live") return window.idt.usageLive();
    if (path === "/api/usage/enable") return window.idt.usageEnable();
    if (path.startsWith("/api/usage/history")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("from")) params.from = q.get("from");
      if (q.get("to")) params.to = q.get("to");
      if (q.get("granularity")) params.granularity = q.get("granularity");
      if (q.get("app_key")) params.app_key = q.get("app_key");
      return window.idt.usageHistory(params);
    }
    if (path === "/api/usage/clear") return window.idt.usageClear();
    if (path === "/api/usage/ignore") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.usageIgnore(body);
    }
    if (path.startsWith("/api/usage/export")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("from")) params.from = q.get("from");
      if (q.get("to")) params.to = q.get("to");
      if (q.get("granularity")) params.granularity = q.get("granularity");
      return window.idt.usageExport(params);
    }
    if (path === "/api/usage/block") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.usageBlock(body);
    }
    if (path === "/api/usage/unblock") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.usageUnblock(body);
    }
    if (path === "/api/lan/devices") return window.idt.lanDevices();
    if (path === "/api/lan/devices/refresh") return window.idt.lanDevicesRefresh();
    if (path === "/api/lan/devices/ping") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanDevicesPing(body);
    }
    if (path === "/api/lan/devices/traceroute") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanDevicesTraceroute(body);
    }
    if (path === "/api/lan/devices/update") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanDevicesUpdate(body);
    }
    if (path.startsWith("/api/lan/devices/export")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      return window.idt.lanDevicesExport({ format: q.get("format") || "csv" });
    }
    if (path === "/api/lan/wol") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanWol(body);
    }
    if (path === "/api/lan/topology") return window.idt.lanTopology();
    if (path === "/api/lan/topology/stop") return window.idt.lanTopologyStop();
    if (path === "/api/lan/sniffer/status") return window.idt.lanSnifferStatus();
    if (path === "/api/lan/sniffer/start") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanSnifferStart(body);
    }
    if (path === "/api/lan/sniffer/stop") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanSnifferStop(body);
    }
    if (path.startsWith("/api/lan/sniffer/events")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("proto")) params.proto = q.get("proto");
      if (q.get("host")) params.host = q.get("host");
      if (q.get("port")) params.port = q.get("port");
      return window.idt.lanSnifferEvents(params);
    }
    if (path === "/api/lan/scan") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanScan(body);
    }
    if (path === "/api/lan/wifi/nearby") {
      const fn = window.idt.lanWifiNearby;
      if (typeof fn !== "function") return { ok: false, error: "not implemented", networks: [] };
      return fn();
    }
    if (path === "/api/lan/discovery") return window.idt.lanDiscovery();
    if (path === "/api/lan/router-notify") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.lanRouterNotify(body);
    }
    if (path === "/api/lan/router/test") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      const fn = window.idt.lanRouterTest;
      if (typeof fn !== "function") return { ok: false, error: "not implemented" };
      return fn(body.target_id ?? body.targetId ?? null);
    }
    if (path === "/api/lan/router/action") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      const fn = window.idt.lanRouterAction;
      if (typeof fn !== "function") return { ok: false, error: "not implemented" };
      return fn(body);
    }
    if (path.startsWith("/api/lan/wifi/history")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = { mac: q.get("mac") || "" };
      const fromRaw = q.get("fromTs") || q.get("from");
      const toRaw = q.get("toTs") || q.get("to");
      if (fromRaw) params.fromTs = Number(fromRaw);
      if (toRaw) params.toTs = Number(toRaw);
      const fn = window.idt.lanWifiHistory;
      if (typeof fn !== "function") return { samples: [] };
      return fn(params);
    }
    if (path === "/api/lan/router/health" || path === "/api/lan/router-health") {
      const fn = window.idt.lanRouterHealth;
      if (typeof fn !== "function") return null;
      return fn();
    }
    if (path === "/api/monitor/pause") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.setPaused(!!body.paused);
    }
    if (path === "/api/monitor/restart") return window.idt.restartMonitor();
    if (path === "/api/app/restart") return window.idt.restartApp();
    if (path === "/api/export/outages") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.exportOutages(body);
    }
    if (path === "/api/export/report") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      return window.idt.exportReport(body);
    }
    if (path.startsWith("/api/traceroute/history")) {
      const q = path.includes("?") ? new URLSearchParams(path.split("?")[1]) : new URLSearchParams();
      const params = {};
      if (q.get("target")) params.target = q.get("target");
      if (q.get("from")) params.from = Number(q.get("from"));
      if (q.get("to")) params.to = Number(q.get("to"));
      if (q.get("limit")) params.limit = Number(q.get("limit"));
      const fn = window.idt.tracerouteHistory;
      if (typeof fn !== "function") return { hops: [], runs: [], rows: [], status: {} };
      return fn(params);
    }
    if (path === "/api/traceroute/run-now") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      const fn = window.idt.tracerouteRunNow;
      if (typeof fn !== "function") return { ok: false, error: "not implemented" };
      return fn(body);
    }
    if (path === "/api/heartbeat/status") {
      const fn = window.idt.heartbeatStatus;
      if (typeof fn !== "function") return { enabled: false };
      return fn();
    }
    if (path === "/api/heartbeat/test") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      const fn = window.idt.heartbeatTest;
      if (typeof fn !== "function") return { ok: false, error: "not implemented" };
      return fn(body);
    }
    throw new Error(`unknown api ${path}`);
  }
  throw new Error("API unavailable");
}

const PILL_ICONS = {
  ok: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="5"/><path d="M3.6 6.1 5.3 7.8 8.6 4.4"/></svg>',
  down: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="6,1 11,6 6,11 1,6"/><path d="M4.3 4.3 7.7 7.7M7.7 4.3 4.3 7.7"/></svg>',
  amber: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 1.4 11 10.2H1L6 1.4Z"/><path d="M6 4.6v2.6M6 8.8h.01"/></svg>',
  unknown: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="6" cy="6" r="5"/><path d="M3.8 6h4.4"/></svg>',
};

function renderPillContent(el, label, kind) {
  const icon = PILL_ICONS[kind] || PILL_ICONS.unknown;
  el.innerHTML = `<span class="pill-icon" aria-hidden="true">${icon}</span><span class="pill-text">${escapeHtml(label)}</span>`;
}

function setPill(el, label, ok) {
  if (!el) return;
  const kind = ok === true ? "ok" : ok === false ? "down" : "unknown";
  renderPillContent(el, label, kind);
  const tip = el.classList.contains("has-tip") ? " has-tip" : "";
  el.className = "pill" + tip + " " + pillKindClass(kind);
}

function pillKindClass(kind) {
  if (kind === "ok") return "pill-ok";
  if (kind === "down") return "pill-down";
  if (kind === "amber") return "pill-amber";
  return "pill-unknown";
}

function paintLayerPills(s, extraClass) {
  const pills = s && s.layer_pills;
  if (!pills) return false;
  const extra = extraClass ? extraClass + " " : "";
  const apply = (el, pill) => {
    if (!el || !pill) return;
    renderPillContent(el, pill.text, pill.kind);
    el.className = `pill ${extra}${pillKindClass(pill.kind)}`.trim();
  };
  apply($("#pillLan"), pills.lan);
  apply($("#pillWan"), pills.wan);
  apply($("#pillDns"), pills.dns);
  apply($("#pillHttp"), pills.http);
  return true;
}

function activateTab(tab, { focusPanel = false } = {}) {
  const btn = $(`.tab[data-tab="${tab}"]`);
  if (!btn) return;
  hideChartTip();
  $$(".tab").forEach((b) => {
    const on = b === btn;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  $$(".panel").forEach((p) => {
    const active = p.id === `panel-${tab}`;
    p.classList.toggle("active", active);
    p.hidden = !active;
  });
  if (tab === "patterns") {
    resetPatternsCharts();
    refreshSummary().then((sum) => remountPatternsCharts(sum));
    refreshLongest();
  }
  if (tab === "history") {
    refreshHistoryToNow();
    refreshHistory();
  }
  if (tab === "system-logs") refreshSystemLogs({ refresh: false });
  if (tab === "connections") {
    setConnView(connView || "devices");
  } else {
    stopConnAutoRefresh();
    stopSniffPoll();
    if (window.idt && window.idt.lanSnifferStop) {
      window.idt.lanSnifferStop({}).catch(() => {});
    }
  }
  if (tab === "speed") {
    resetSpeedTrendChart();
    refreshSpeed().then(() => queueSpeedTrendMount(lastSpeedTrendTests));
  }
  if (tab === "settings") loadSettings().catch(() => {});
  if (tab === "monitors") refreshMonitors();
  if (tab === "overview") {
    refreshStatus();
    refreshSummary().then(() => scheduleChartsResize());
  }
  if (focusPanel) {
    const panel = document.getElementById(`panel-${tab}`);
    const first = panel?.querySelector(
      'button:not([hidden]), [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    if (first) first.focus();
  } else {
    btn.focus();
  }
  // After panel show/hide + CSS animation, force Chart.js to the live box size.
  scheduleChartsResize();
}

/** HTML chart tips via direct mouse→scale mapping (Chart.js hit-testing is flaky here). */
function ensureChartTipEl() {
  let el = document.getElementById("chartJsTooltip");
  if (el) return el;
  el = document.createElement("div");
  el.id = "chartJsTooltip";
  el.className = "chart-js-tooltip";
  el.setAttribute("role", "tooltip");
  el.hidden = true;
  document.body.appendChild(el);
  return el;
}

function hideChartTip() {
  const el = document.getElementById("chartJsTooltip");
  if (el) {
    el.classList.remove("is-open", "is-below");
    el.hidden = true;
  }
  if (chartTipAnchor) {
    chartTipAnchor.removeAttribute("aria-describedby");
    chartTipAnchor = null;
  }
}

function showChartTipHtml(html, clientX, clientY) {
  const el = ensureChartTipEl();
  el.hidden = false;
  el.innerHTML = html;
  el.classList.remove("is-below");
  el.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth - 8))}px`;
  el.style.top = `${Math.max(8, clientY)}px`;
  el.classList.add("is-open");
  const th = el.offsetHeight;
  if (clientY - th - 10 < 8) {
    el.classList.add("is-below");
    el.style.top = `${Math.min(window.innerHeight - 8, clientY)}px`;
  }
}

function chartTipPayloadAt(chart, index) {
  const fmt = chart.$tipFormat;
  if (!fmt) return null;
  const payload = fmt(index, chart);
  if (!payload || (!payload.title && !(payload.lines && payload.lines.length))) return null;
  return (
    (payload.title ? `<span class="tip-title">${escapeHtml(String(payload.title))}</span>` : "") +
    (payload.lines || [])
      .map((ln) => `<span class="tip-line">${escapeHtml(String(ln))}</span>`)
      .join("")
  );
}

function chartTipCoordsForIndex(chart, index) {
  const canvas = chart.canvas;
  const area = chart.chartArea;
  const xScale = chart.scales?.x;
  if (!canvas || !area || !xScale) return null;
  const cx = xScale.getPixelForValue(index);
  const rect = canvas.getBoundingClientRect();
  return {
    clientX: rect.left + (cx / chart.width) * rect.width,
    clientY: rect.top + ((area.top + area.bottom) / 2 / chart.height) * rect.height,
  };
}

function openChartTip(chart, index, clientX, clientY) {
  const html = chartTipPayloadAt(chart, index);
  if (!html) {
    hideChartTip();
    return;
  }
  chart.$tipIndex = index;
  showChartTipHtml(html, clientX, clientY);
  const canvas = chart.canvas;
  if (canvas) {
    chartTipAnchor = canvas;
    canvas.setAttribute("aria-describedby", "chartJsTooltip");
  }
}

function setupChartTipGlobal() {
  if (chartTipScrollWired) return;
  chartTipScrollWired = true;
  window.addEventListener("scroll", () => hideChartTip(), true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideChartTip();
  });
}

function unwireChartTip(chart) {
  if (!chart || !chart.$tipWired) return;
  const canvas = chart.canvas;
  const h = chart.$tipHandlers;
  if (canvas && h) {
    if (h.mousemove) canvas.removeEventListener("mousemove", h.mousemove);
    if (h.mouseleave) canvas.removeEventListener("mouseleave", h.mouseleave);
    if (h.keydown) canvas.removeEventListener("keydown", h.keydown);
    if (h.blur) canvas.removeEventListener("blur", h.blur);
  }
  if (canvas) {
    canvas.removeAttribute("tabindex");
    canvas.removeAttribute("aria-describedby");
    canvas.removeAttribute("role");
  }
  if (chartTipAnchor === canvas) chartTipAnchor = null;
  chart.$tipWired = false;
  chart.$tipHandlers = null;
  chart.$tipFormat = null;
  chart.$tipIndex = null;
}

function wireChartTip(chart, formatIndex) {
  if (!chart) return;
  unwireChartTip(chart);
  chart.$tipWired = true;
  chart.$tipFormat = formatIndex;
  chart.$tipIndex = null;
  const canvas = chart.canvas;
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.style.pointerEvents = "auto";

  const onMouseMove = (evt) => {
    const area = chart.chartArea;
    const xScale = chart.scales?.x;
    if (!area || !xScale) {
      hideChartTip();
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) {
      hideChartTip();
      return;
    }
    const x = ((evt.clientX - rect.left) / rect.width) * chart.width;
    const y = ((evt.clientY - rect.top) / rect.height) * chart.height;
    if (x < area.left || x > area.right || y < area.top || y > area.bottom) {
      hideChartTip();
      return;
    }
    let index = xScale.getValueForPixel(x);
    if (typeof index !== "number" || Number.isNaN(index)) {
      hideChartTip();
      return;
    }
    index = Math.round(index);
    const n = chart.data.labels?.length || 0;
    if (index < 0 || index >= n) {
      hideChartTip();
      return;
    }
    openChartTip(chart, index, evt.clientX, evt.clientY);
  };

  const onKeyDown = (evt) => {
    if (evt.key === "Escape") {
      hideChartTip();
      return;
    }
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(evt.key)) return;
    evt.preventDefault();
    const n = chart.data.labels?.length || 0;
    if (n === 0) return;
    let index = chart.$tipIndex ?? 0;
    if (evt.key === "ArrowRight") index = Math.min(n - 1, index + 1);
    if (evt.key === "ArrowLeft") index = Math.max(0, index - 1);
    if (evt.key === "Home") index = 0;
    if (evt.key === "End") index = n - 1;
    const coords = chartTipCoordsForIndex(chart, index);
    if (!coords) return;
    openChartTip(chart, index, coords.clientX, coords.clientY);
  };

  chart.$tipHandlers = {
    mousemove: onMouseMove,
    mouseleave: hideChartTip,
    keydown: onKeyDown,
    blur: hideChartTip,
  };
  canvas.addEventListener("mousemove", onMouseMove);
  canvas.addEventListener("mouseleave", hideChartTip);
  canvas.addEventListener("keydown", onKeyDown);
  canvas.addEventListener("blur", hideChartTip);
  setupChartTipGlobal();
}

function chartBarPlugins() {
  return {
    legend: { display: false },
    tooltip: { enabled: false },
  };
}

function barTipFormatter(unitSingular, unitPlural) {
  return (index, chart) => {
    const title = chart.data.labels?.[index] ?? "";
    const v = chart.data.datasets?.[0]?.data?.[index];
    if (v == null || Number.isNaN(Number(v))) {
      return { title, lines: ["No data"] };
    }
    const n = Number(v);
    const unit = n === 1 ? unitSingular : unitPlural;
    return { title, lines: [`${n} ${unit}`] };
  };
}

function setupTabs() {
  const tabs = $$(".tab");
  tabs.forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.tab));
  });
  const tablist = $(".tabs");
  if (!tablist) return;
  tablist.addEventListener("keydown", (e) => {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const isSimple = document.documentElement.dataset.uiMode === "simple";
    const visibleTabs = tabs.filter(
      (b) => !(isSimple && b.getAttribute("data-advanced-only") === "true") && !b.hidden
    );
    if (!visibleTabs.length) return;
    const i = visibleTabs.indexOf(document.activeElement);
    if (i < 0) return;
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % visibleTabs.length;
    if (e.key === "ArrowLeft") next = (i - 1 + visibleTabs.length) % visibleTabs.length;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = visibleTabs.length - 1;
    visibleTabs[next].focus();
    activateTab(visibleTabs[next].dataset.tab);
  });
}

function chartScaleOpts() {
  return {
    x: {
      grid: { color: chartTheme.grid },
      ticks: { autoSkip: true, maxRotation: 0, maxTicksLimit: 6 },
    },
    y: {
      beginAtZero: true,
      grid: { color: chartTheme.grid },
      ticks: { maxTicksLimit: 6 },
    },
  };
}

function chartPanelHidden(canvas) {
  return !!canvas?.closest(".panel")?.hasAttribute("hidden");
}

function patternsPanelVisible() {
  const panel = document.getElementById("panel-patterns");
  return !!(panel && !panel.hidden && panel.classList.contains("active"));
}

function chartBoxReady(canvas) {
  const box = canvas?.closest(".chart-box") || canvas?.parentElement;
  if (!box) return false;
  return box.clientWidth >= 8 && box.clientHeight >= 8;
}

function scheduleChartsResize() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      Chart.defaults.devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);
      for (const c of [sparkChart, latencyChart, hourChart, dowChart, speedTrendChart, usageTrendChart, deviceWifiChart]) {
        fitChartToBox(c);
      }
    });
  });
}

function resizeChartSoon(chart) {
  if (!chart) return;
  requestAnimationFrame(() => fitChartToBox(chart));
}

function setupChartResize() {
  let raf = 0;
  const schedule = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      raf = 0;
      scheduleChartsResize();
    });
  };
  window.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  // Catch layout changes that don't always emit window.resize in Electron.
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(schedule);
    document.querySelectorAll(".chart-box").forEach((el) => ro.observe(el));
    const main = document.querySelector("main");
    if (main) ro.observe(main);
  }
}

function resetPatternsCharts() {
  for (const key of ["hour", "dow"]) {
    const chart = key === "hour" ? hourChart : dowChart;
    if (!chart) continue;
    unwireChartTip(chart);
    try {
      chart.destroy();
    } catch {
      /* ignore */
    }
    chartEnterDone[key] = false;
  }
  hourChart = null;
  dowChart = null;
}

function prepCanvasBox(canvas) {
  const box = canvas.closest(".chart-box");
  const rect = box?.getBoundingClientRect();
  const w = Math.max(16, Math.floor(rect?.width || 300));
  const h = Math.max(16, Math.floor(rect?.height || 200));
  canvas.style.display = "block";
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  return { w, h };
}

let lastPatternsSum = null;

/** Remount Patterns charts after the panel has real layout (avoids 0-height Chart.js canvases). */
function remountPatternsCharts(sum) {
  if (sum) lastPatternsSum = sum;
  if (!patternsPanelVisible()) return;
  resetPatternsCharts();
  const data = lastPatternsSum || sum || {};
  const run = (attempt = 0) => {
    if (!patternsPanelVisible()) return;
    const hourCanvas = $("#hourChart");
    const dowCanvas = $("#dowChart");
    if (!chartBoxReady(hourCanvas) || !chartBoxReady(dowCanvas)) {
      if (attempt < 60) requestAnimationFrame(() => run(attempt + 1));
      return;
    }
    ensureHour(data.by_hour || []);
    ensureDow(data.by_dow || []);
    fitChartToBox(hourChart);
    fitChartToBox(dowChart);
  };
  requestAnimationFrame(() => requestAnimationFrame(() => run(0)));
}

function chartAnimOnce(_key) {
  // Animations race Electron layout/resize: Chart.js defers resize while animating,
  // leaving blank canvases whose scales still power our custom tooltips.
  return false;
}

function fitChartToBox(chart) {
  if (!chart?.canvas) return;
  const box = chart.canvas.closest(".chart-box");
  if (!box) return;
  const rect = box.getBoundingClientRect();
  const w = Math.floor(rect.width);
  const h = Math.floor(rect.height);
  if (w < 16 || h < 16) return;
  try {
    if (typeof chart.stop === "function") chart.stop();
    chart.options.devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);
    chart.canvas.style.width = `${w}px`;
    chart.canvas.style.height = `${h}px`;
    chart.resize(w, h);
    if (typeof chart.draw === "function") chart.draw();
  } catch {
    /* torn down */
  }
}

function ensureSpark(data) {
  const ctx = $("#sparkChart");
  if (!ctx) return;
  const labels = data.map((_, i) => {
    const h = new Date(Date.now() - (23 - i) * 3600_000).getHours();
    return `${h}:00`;
  });
  const values = data.map((s) => Math.round(s));
  if (sparkChart) {
    sparkChart.data.labels = labels;
    sparkChart.data.datasets[0].data = values;
    sparkChart.update("none");
    if (!chartPanelHidden(ctx)) resizeChartSoon(sparkChart);
    return;
  }
  if (chartPanelHidden(ctx)) return;
  sparkChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [{
        label: "Downtime (s)",
        data: values,
        backgroundColor: chartTheme.domain.lan,
        borderRadius: 2,
      }],
    },
    options: {
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: chartBarPlugins(),
      scales: {
        ...chartScaleOpts(),
        y: { ...chartScaleOpts().y, ticks: { callback: (v) => `${v}s` } },
      },
    },
  });
  wireChartTip(sparkChart, barTipFormatter("second downtime", "seconds downtime"));
  resizeChartSoon(sparkChart);
}

function latencySparkLabels(n) {
  const count = Math.max(1, n);
  const start = Date.now() - 6 * 3600_000;
  // Sparse labels only. Chart.js still plots all points; dense time strings overlap.
  const labelEvery = Math.max(1, Math.ceil(count / 6));
  return Array.from({ length: count }, (_, i) => {
    if (i % labelEvery !== 0 && i !== count - 1) return "";
    const t = start + (i / Math.max(1, count - 1)) * 6 * 3600_000;
    return new Date(t).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  });
}

function ensureLatency(data) {
  const ctx = $("#latencyChart");
  const empty = $("#latencyEmpty");
  if (!ctx) return;
  const series = Array.isArray(data) ? data : [];
  const has = series.some((v) => v != null);
  const wrap = ctx.closest(".chart-wrap");
  if (wrap) wrap.classList.toggle("is-empty", !has);
  if (empty) {
    empty.hidden = has;
    empty.setAttribute("aria-hidden", has ? "true" : "false");
  }
  if (!has) {
    if (latencyChart) {
      unwireChartTip(latencyChart);
      latencyChart.destroy();
      latencyChart = null;
      chartEnterDone.latency = false;
    }
    hideChartTip();
    return;
  }
  const labels = latencySparkLabels(series.length);
  const values = series.map((v) => (v == null ? null : Number(v)));
  if (latencyChart) {
    latencyChart.data.labels = labels;
    latencyChart.data.datasets[0].data = values;
    latencyChart.update("none");
    if (!chartPanelHidden(ctx)) resizeChartSoon(latencyChart);
    return;
  }
  if (chartPanelHidden(ctx)) return;
  latencyChart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "Latency",
        data: values,
        borderColor: chartTheme.domain.latency,
        backgroundColor: "rgba(91, 159, 212, 0.12)",
        fill: true,
        tension: 0.35,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointHitRadius: 16,
        spanGaps: true,
      }],
    },
    options: {
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false },
      },
      scales: {
        ...chartScaleOpts(),
        y: {
          ...chartScaleOpts().y,
          beginAtZero: true,
          ticks: { callback: (v) => `${v} ms` },
        },
      },
    },
  });
  wireChartTip(latencyChart, (index, chart) => {
    const title = chart.data.labels?.[index] ?? "";
    const v = chart.data.datasets?.[0]?.data?.[index];
    if (v == null || Number.isNaN(Number(v))) {
      return { title, lines: ["No sample"] };
    }
    return { title, lines: [`${v} ms`] };
  });
  resizeChartSoon(latencyChart);
}

function ensureHour(data) {
  const ctx = $("#hourChart");
  const empty = $("#hourEmpty");
  if (!ctx) return;
  const values = Array.isArray(data) ? data : [];
  const has = values.some((v) => Number(v) > 0);
  const wrap = ctx.closest(".chart-wrap");
  if (wrap) wrap.classList.toggle("is-empty", !has);
  if (empty) {
    empty.hidden = has;
    empty.setAttribute("aria-hidden", has ? "true" : "false");
  }
  if (!has) {
    if (hourChart) {
      unwireChartTip(hourChart);
      hourChart.destroy();
      hourChart = null;
      chartEnterDone.hour = false;
    }
    hideChartTip();
    return;
  }
  // Never touch Chart.js while Patterns is hidden. Resize-to-zero blanks the canvas.
  // while tooltips still work off stale scales.
  if (!patternsPanelVisible() || !chartBoxReady(ctx)) return;
  const labels = Array.from({ length: 24 }, (_, i) => (i % 3 === 0 ? `${i}:00` : ""));
  if (hourChart) {
    hourChart.data.labels = labels;
    hourChart.data.datasets[0].data = values;
    fitChartToBox(hourChart);
    return;
  }
  prepCanvasBox(ctx);
  hourChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [{
        label: "Outage starts",
        data: values,
        backgroundColor: chartTheme.domain.dns,
        borderColor: "rgba(91, 159, 212, 0.95)",
        borderWidth: 1,
        borderRadius: 2,
      }],
    },
    options: {
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: chartBarPlugins(),
      scales: {
        ...chartScaleOpts(),
        y: { ...chartScaleOpts().y, ticks: { stepSize: 1 } },
      },
    },
  });
  wireChartTip(hourChart, barTipFormatter("outage start", "outage starts"));
  fitChartToBox(hourChart);
}

function ensureDow(data) {
  const ctx = $("#dowChart");
  const empty = $("#dowEmpty");
  if (!ctx) return;
  const values = Array.isArray(data) ? data : [];
  const has = values.some((v) => Number(v) > 0);
  const wrap = ctx.closest(".chart-wrap");
  if (wrap) wrap.classList.toggle("is-empty", !has);
  if (empty) {
    empty.hidden = has;
    empty.setAttribute("aria-hidden", has ? "true" : "false");
  }
  if (!has) {
    if (dowChart) {
      unwireChartTip(dowChart);
      dowChart.destroy();
      dowChart = null;
      chartEnterDone.dow = false;
    }
    hideChartTip();
    return;
  }
  if (!patternsPanelVisible() || !chartBoxReady(ctx)) return;
  const labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  if (dowChart) {
    dowChart.data.labels = labels;
    dowChart.data.datasets[0].data = values;
    fitChartToBox(dowChart);
    return;
  }
  prepCanvasBox(ctx);
  dowChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [{
        label: "Outage starts",
        data: values,
        backgroundColor: chartTheme.domain.wan,
        borderColor: "rgba(230, 180, 80, 0.95)",
        borderWidth: 1,
        borderRadius: 2,
      }],
    },
    options: {
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: chartBarPlugins(),
      scales: chartScaleOpts(),
    },
  });
  wireChartTip(dowChart, barTipFormatter("outage start", "outage starts"));
  fitChartToBox(dowChart);
}

function speedTrendLabels(rows) {
  return rows.map((t) => {
    const d = new Date(Number(t.tested_at) * 1000);
    if (Number.isNaN(d.getTime())) return "-";
    const md = `${d.getMonth() + 1}/${d.getDate()}`;
    const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
    return `${md} ${hm}`;
  });
}

function speedPanelVisible() {
  const panel = document.getElementById("panel-speed");
  return !!(panel && !panel.hidden && panel.classList.contains("active"));
}

let lastSpeedTrendTests = [];
let speedTrendMountRaf = 0;

function resetSpeedTrendChart() {
  if (!speedTrendChart) return;
  unwireChartTip(speedTrendChart);
  try {
    speedTrendChart.destroy();
  } catch {
    /* ignore */
  }
  speedTrendChart = null;
  chartEnterDone.speed = false;
}

/** Create/fit the throughput chart only after the Speed panel box has real pixels. */
function queueSpeedTrendMount(tests, attempt = 0) {
  if (tests) lastSpeedTrendTests = Array.isArray(tests) ? tests : [];
  if (speedTrendMountRaf) cancelAnimationFrame(speedTrendMountRaf);
  speedTrendMountRaf = requestAnimationFrame(() => {
    speedTrendMountRaf = 0;
    if (!speedPanelVisible()) return;
    const ctx = $("#speedTrendChart");
    if (!ctx || !chartBoxReady(ctx)) {
      if (attempt < 60) queueSpeedTrendMount(null, attempt + 1);
      return;
    }
    buildSpeedTrendChart(lastSpeedTrendTests);
  });
}

function buildSpeedTrendChart(tests) {
  const ctx = $("#speedTrendChart");
  const empty = $("#speedTrendEmpty");
  if (!ctx || !speedPanelVisible()) return;

  const rows = [...(tests || [])]
    .filter((t) => t && t.tested_at != null)
    .sort((a, b) => Number(a.tested_at) - Number(b.tested_at));
  const has = rows.length > 0;
  const wrap = ctx.closest(".chart-wrap");
  if (wrap) wrap.classList.toggle("is-empty", !has);
  if (empty) {
    const msg = empty.querySelector("p");
    if (msg) msg.textContent = "No speed tests yet. Run a test to build history.";
    empty.hidden = has;
    empty.setAttribute("aria-hidden", has ? "true" : "false");
  }
  if (!has) {
    resetSpeedTrendChart();
    hideChartTip();
    return;
  }

  const labels = speedTrendLabels(rows);
  const down = rows.map((t) => Number(t.download_mbps));
  const up = rows.map((t) => Number(t.upload_mbps));
  const yMax = Math.max(...down.filter((n) => !Number.isNaN(n)), ...up.filter((n) => !Number.isNaN(n)), 10) * 1.1;

  if (speedTrendChart) {
    speedTrendChart.data.labels = labels;
    speedTrendChart.data.datasets[0].data = down;
    speedTrendChart.data.datasets[1].data = up;
    speedTrendChart.options.scales.y.suggestedMax = yMax;
    fitChartToBox(speedTrendChart);
    return;
  }

  // Pre-size canvas before Chart.js init (responsive:false starts blank otherwise).
  prepCanvasBox(ctx);

  speedTrendChart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Down",
          data: down,
          borderColor: chartTheme.domain.down,
          backgroundColor: "transparent",
          tension: 0.3,
          pointRadius: 3,
          pointHoverRadius: 5,
          pointHitRadius: 16,
        },
        {
          label: "Up",
          data: up,
          borderColor: chartTheme.domain.up,
          backgroundColor: "transparent",
          tension: 0.3,
          pointRadius: 3,
          pointHoverRadius: 5,
          pointHitRadius: 16,
        },
      ],
    },
    options: {
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { labels: { boxWidth: 10 } },
        tooltip: { enabled: false },
      },
      scales: {
        ...chartScaleOpts(),
        y: {
          ...chartScaleOpts().y,
          suggestedMax: yMax,
          ticks: { callback: (v) => `${v}` },
        },
      },
    },
  });
  wireChartTip(speedTrendChart, (index, chart) => {
    const title = chart.data.labels?.[index] ?? "";
    const lines = (chart.data.datasets || []).map((ds) => {
      const v = ds.data?.[index];
      if (v == null || Number.isNaN(Number(v))) return `${ds.label}: -`;
      return `${ds.label}: ${Number(v).toFixed(1)} Mbps`;
    });
    return { title, lines };
  });
  fitChartToBox(speedTrendChart);
}

function ensureSpeedTrend(tests) {
  lastSpeedTrendTests = Array.isArray(tests) ? tests : [];
  const ctx = $("#speedTrendChart");
  const empty = $("#speedTrendEmpty");
  if (!ctx) return;
  const rows = lastSpeedTrendTests.filter((t) => t && t.tested_at != null);
  const has = rows.length > 0;
  const wrap = ctx.closest(".chart-wrap");
  if (wrap) wrap.classList.toggle("is-empty", !has);
  if (empty) {
    const msg = empty.querySelector("p");
    if (msg) msg.textContent = "No speed tests yet. Run a test to build history.";
    empty.hidden = has;
    empty.setAttribute("aria-hidden", has ? "true" : "false");
  }
  if (!has) {
    resetSpeedTrendChart();
    hideChartTip();
    return;
  }
  if (!speedPanelVisible()) return;
  queueSpeedTrendMount(lastSpeedTrendTests);
}

function outageWifiVerdict(outage, snap) {
  const v = (snap && snap.wifi_verdict) || (outage && outage.wifi_verdict) || null;
  if (!v || !v.code) return null;
  return v;
}

function wifiVerdictBadgeHtml(v) {
  if (!v || !v.code || v.code === "unknown") return "";
  const label = v.label || v.code;
  const evidence = Array.isArray(v.evidence) ? v.evidence.join(" ") : "";
  return ` <button type="button" class="wifi-verdict-badge code-${escapeHtml(String(v.code))}" data-goto-tab="system-logs" title="${escapeHtml(
    evidence
  )}">${escapeHtml(label)}</button>`;
}

function parseSnapshot(raw) {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function formatSnapshotBlock(label, snap) {
  if (!snap) return "";
  const data = label === "Closed" ? snap.at_close : snap.at_open;
  if (!data) return "";
  const a = data.adapter;
  const radioBits = [];
  if (a && a.ssid) radioBits.push(`SSID ${a.ssid}`);
  if (a && a.bssid) radioBits.push(`BSSID ${a.bssid}`);
  if (a && a.band) radioBits.push(`${a.band}${a.channel != null ? ` ch ${a.channel}` : ""}`);
  if (a && a.rssi != null) radioBits.push(`${Math.round(Number(a.rssi))} dBm`);
  else if (a && a.signal != null) radioBits.push(`${a.signal}%`);
  if (a && (a.tx_mbps != null || a.rx_mbps != null)) {
    radioBits.push(`TX ${a.tx_mbps != null ? Math.round(Number(a.tx_mbps)) : "-"} / RX ${a.rx_mbps != null ? Math.round(Number(a.rx_mbps)) : "-"} Mbps`);
  }
  if (a && a.state) radioBits.push(a.state);
  const adapter =
    a && a.name
      ? `${a.type === "wifi" ? "Wi‑Fi" : a.type === "ethernet" ? "Ethernet" : "Adapter"} ${a.name}${
          radioBits.length ? ` · ${radioBits.join(" · ")}` : a.signal != null ? ` ${a.signal}%` : ""
        }`
      : "adapter -";
  const flags = [
    `LAN ${data.lan_ok === true ? "up" : data.lan_ok === false ? "down" : "-"}`,
    `WAN ${data.wan_ok === true ? "up" : data.wan_ok === false ? "down" : "-"}`,
    `DNS ${data.dns_ok === true ? "up" : data.dns_ok === false ? "down" : "-"}`,
    `HTTP ${data.http_ok === true ? "up" : data.http_ok === false ? "down" : "-"}`,
  ].join(" · ");
  const lat = data.latency_ms != null ? `${Math.round(data.latency_ms)} ms` : "-";
  const gw = data.gateway || "-";
  let html = `<div><strong>${escapeHtml(label)}</strong> · ${escapeHtml(adapter)} · gw ${escapeHtml(gw)} · ${escapeHtml(lat)}<br>${escapeHtml(flags)}</div>`;
  const hops = snap.traceroute && Array.isArray(snap.traceroute.hops) ? snap.traceroute.hops : null;
  if (hops && hops.length) {
    const rows = hops.map((h) => `<tr><td>${escapeHtml(String(h.hop ?? "-"))}</td><td>${escapeHtml(String(h.ip || "*"))}</td><td>${escapeHtml(h.rtt_ms != null ? h.rtt_ms + " ms" : "*")}</td></tr>`).join("");
    html += `<table class="traceroute-table"><thead><tr><th>#</th><th>Host</th><th>RTT</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  return html;
}

function emptyStateHtml(cols, title, body, actionHtml = "") {
  return `<tr><td colspan="${cols}" class="empty-state">
    <p class="empty-state-title">${escapeHtml(title)}</p>
    <p class="empty-state-body">${escapeHtml(body)}</p>
    ${actionHtml ? `<div class="empty-state-actions">${actionHtml}</div>` : ""}
  </td></tr>`;
}

function renderOutageRows(tbody, rows, {
  showEnded = true,
  editableNotes = false,
  emptyMsg = "No outages",
  emptyTitle = null,
  emptyActionHtml = "",
  expandable = false,
} = {}) {
  const now = Date.now() / 1000;
  const cols = (showEnded ? 5 : 4) + (expandable ? 1 : 0);
  if (!rows.length) {
    tbody.innerHTML = emptyStateHtml(
      cols,
      emptyTitle || emptyMsg,
      emptyTitle ? emptyMsg : "Try a wider range or clear filters.",
      emptyActionHtml
    );
    return;
  }
  tbody.innerHTML = rows.map((o) => {
    const open = o.ended_at == null;
    const dur = o.duration_ms != null ? o.duration_ms : Math.floor((now - o.started_at) * 1000);
    const typ = safeOutageType(o.type);
    const snap = parseSnapshot(o.snapshot_json);
    const verdict = outageWifiVerdict(o, snap);
    const hopCorr = o.hop_correlation || null;
    const hopBadge = hopCorr
      ? `<span class="hop-corr-badge" title="${escapeHtml(hopCorr.summary || "")}">Hop ${escapeHtml(String(hopCorr.first_failing_hop))} loss</span>`
      : "";
    const hasSnap = !!(
      hopCorr ||
      (snap &&
        (snap.at_open || snap.at_close || snap.adapter || snap.lan_ok != null || snap.traceroute || snap.wifi_verdict))
    );
    const notesCell = editableNotes
      ? `<td class="notes-cell">
          <input type="text" class="notes-input" data-outage-id="${Number(o.id)}"
            value="${escapeHtml(o.notes || "")}" maxlength="2000" placeholder="Add note…"
            aria-label="Outage note" />
        </td>`
      : `<td>${o.notes ? escapeHtml(o.notes) : ""}</td>`;
    const expandBtn = expandable
      ? `<td>${hasSnap
        ? `<button type="button" class="row-expand" aria-expanded="false" aria-controls="snapshot-${Number(o.id)}" aria-label="Show incident snapshot" data-expand="${Number(o.id)}">▸</button>`
        : ""}</td>`
      : "";
    const detail = expandable && hasSnap
      ? `<tr class="snapshot-row" id="snapshot-${Number(o.id)}" hidden data-for="${Number(o.id)}">
          <td colspan="${cols}" class="snapshot-detail">
            ${snap ? formatSnapshotBlock("Opened", snap) : ""}
            ${snap ? formatSnapshotBlock("Closed", snap) : ""}
            ${verdict ? `<div><strong>Drop</strong> · ${escapeHtml(verdict.label || verdict.code)}${verdict.evidence && verdict.evidence.length ? ` · ${escapeHtml(verdict.evidence.join(" "))}` : ""}</div>` : ""}
            ${hopCorr ? `<div><strong>Upstream traceroute</strong> · ${escapeHtml(hopCorr.summary || "")}</div>` : ""}
          </td>
        </tr>`
      : "";
    return `<tr class="${open ? "open-row" : ""}" data-outage-row="${Number(o.id)}">
      ${expandBtn}
      <td class="type-${typ}">${escapeHtml(typ.toUpperCase())}${wifiVerdictBadgeHtml(verdict)}${hopBadge}</td>
      <td>${fmtTs(o.started_at)}</td>
      ${showEnded ? `<td>${open ? "ongoing" : fmtTs(o.ended_at)}</td>` : ""}
      <td class="dur">${fmtDuration(dur)}${open ? "…" : ""}</td>
      ${notesCell}
    </tr>${detail}`;
  }).join("");

  if (expandable) {
    tbody.querySelectorAll(".row-expand").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-expand");
        const detail = tbody.querySelector(`.snapshot-row[data-for="${id}"]`);
        if (!detail) return;
        const open = detail.hidden;
        detail.hidden = !open;
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        btn.setAttribute("aria-label", open ? "Hide incident snapshot" : "Show incident snapshot");
        btn.textContent = open ? "▾" : "▸";
      });
    });
  }

  if (editableNotes) {
    tbody.querySelectorAll(".notes-input").forEach((input) => {
      let last = input.value;
      const save = async () => {
        if (input.value === last) return;
        const id = Number(input.dataset.outageId);
        if (!Number.isFinite(id) || id <= 0) return;
        try {
          await api("/api/outages/notes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, notes: input.value }),
          });
          last = input.value;
          input.classList.remove("error");
          input.removeAttribute("aria-invalid");
          input.classList.add("saved");
          const notesLive = $("#notesLive");
          if (notesLive) {
            notesLive.textContent = "Note saved";
            setTimeout(() => { notesLive.textContent = ""; }, 1500);
          }
          setTimeout(() => input.classList.remove("saved"), 800);
        } catch (err) {
          console.error(err);
          input.classList.add("error");
          input.setAttribute("aria-invalid", "true");
          const notesLive = $("#notesLive");
          if (notesLive) {
            notesLive.textContent = `Could not save note: ${err.message || err}`;
          }
          setTimeout(() => input.classList.remove("error"), 1200);
        }
      };
      input.addEventListener("change", save);
      input.addEventListener("blur", save);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          input.blur();
        }
      });
    });
  }
  bindOutageRowTips(tbody);
}

function outageTypeTip(typ) {
  return LAYER_TIPS[String(typ || "").toLowerCase()]?.meaning || `Outage domain: ${typ}`;
}

function bindOutageRowTips(tbody) {
  if (!tbody) return;
  tbody.querySelectorAll(":scope > tr").forEach((tr) => {
    if (tr.classList.contains("snapshot-row")) return;
    const tds = [...tr.children].filter((el) => el.tagName === "TD");
    const typeTd = tds.find((td) => /type-/.test(td.className)) || tds[tds[0]?.querySelector?.(".row-expand") ? 1 : 0];
    if (typeTd && !typeTd.classList.contains("has-tip")) {
      const typ = (typeTd.textContent || "").trim().toLowerCase();
      typeTd.classList.add("has-tip");
      typeTd.tabIndex = 0;
      typeTd.setAttribute("data-tip-text", outageTypeTip(typ));
    }
  });
  bindTooltips(tbody);
}

function timelineTooltip(o, { now = Date.now() / 1000 } = {}) {
  const typ = safeOutageType(o.type).toUpperCase();
  const open = o.ended_at == null;
  const end = open ? now : o.ended_at;
  const durMs = o.duration_ms != null
    ? o.duration_ms
    : Math.floor((end - o.started_at) * 1000);
  const range = `${fmtTs(o.started_at)} → ${open ? "ongoing" : fmtTs(o.ended_at)}`;
  let tip = `${typ} · ${range} · ${fmtDuration(durMs)}${open ? "…" : ""}`;
  if (o.count != null && Number(o.count) > 1) tip += ` · ${o.count} events`;
  return tip;
}

function renderSplit(el, win) {
  if (!el || !win) return;
  const parts = ["lan", "wan", "dns", "http"].map((k) => {
    const w = win[k] || {};
    if (!(w.count || w.downtime_ms)) return "";
    return `<span class="split-pill ${k} pressable">${k.toUpperCase()} ${fmtDuration(w.downtime_ms)} · ${w.count || 0}</span>`;
  }).filter(Boolean);
  el.innerHTML = parts.join("") || `<span class="split-pill">No events</span>`;
}

function renderTimeline(el, events, { now = Date.now() / 1000 } = {}) {
  if (!el) return;
  const start = now - 86400;
  const span = 86400;
  const rows = events || [];
  if (!rows.length) {
    el.innerHTML = `<div class="timeline-empty empty-state">
      <p class="empty-state-title">Clear stretch</p>
      <p class="empty-state-body muted">No outages in the last 24 hours</p>
    </div>`;
    return;
  }
  const blocks = rows.map((o) => {
    const typ = safeOutageType(o.type);
    const oStart = Math.max(o.started_at, start);
    const oEnd = Math.min(o.ended_at != null ? o.ended_at : now, now);
    if (oEnd <= oStart) return "";
    const left = ((oStart - start) / span) * 100;
    const width = Math.max(0.35, ((oEnd - oStart) / span) * 100);
    const tip = timelineTooltip(o, { now });
    return `<div class="tl-block ${typ} has-tip" style="left:${left}%;width:${width}%"
      tabindex="0" role="img" data-tip-text="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}"></div>`;
  }).join("");
  el.innerHTML = `<div class="timeline-track">${blocks}</div>
    <div class="timeline-axis"><span>−24h</span><span>−12h</span><span>now</span></div>`;
  bindTooltips(el);
}

function paintProvider(provider) {
  const strip = $("#providerStrip");
  if (!strip) return;
  const has =
    provider &&
    (provider.isp || provider.server_name || provider.server_location || provider.ping_ms != null);
  strip.classList.toggle("is-empty", !has);
  const empty = $("#providerEmpty");
  if (empty) empty.hidden = !!has;
  if (!has) {
    if ($("#providerIsp")) $("#providerIsp").textContent = "-";
    if ($("#providerServer")) $("#providerServer").textContent = "";
    if ($("#providerPingChip")) $("#providerPingChip").hidden = true;
    if ($("#providerWhenChip")) $("#providerWhenChip").hidden = true;
    return;
  }
  $("#providerIsp").textContent = provider.isp || "Unknown ISP";
  const area = [provider.server_name, provider.server_location].filter(Boolean).join(" · ");
  $("#providerServer").textContent = area
    ? `Closest server · ${area}`
    : "Closest server · unknown";
  const pingChip = $("#providerPingChip");
  if (pingChip) {
    const showPing = provider.ping_ms != null;
    pingChip.hidden = !showPing;
    if (showPing) $("#providerPing").textContent = `${Number(provider.ping_ms).toFixed(1)} ms`;
  }
  const whenChip = $("#providerWhenChip");
  if (whenChip) {
    const showWhen = provider.tested_at != null;
    whenChip.hidden = !showWhen;
    if (showWhen) $("#providerWhen").textContent = fmtTs(provider.tested_at);
  }
}

function paintQuality(q, degraded) {
  const strip = $("#qualityStrip");
  if (!strip) return;
  const has = q && (q.loss_pct != null || q.jitter_ms != null || q.latency_avg_ms != null);
  strip.classList.toggle("has-data", !!has);
  if ($("#qualityLoss")) {
    $("#qualityLoss").textContent = q && q.loss_pct != null ? `${q.loss_pct}%` : "-";
  }
  if ($("#qualityJitter")) {
    $("#qualityJitter").textContent = q && q.jitter_ms != null ? `${q.jitter_ms} ms` : "-";
  }
  if ($("#qualityAvg")) {
    $("#qualityAvg").textContent =
      q && q.latency_avg_ms != null ? `${q.latency_avg_ms} ms` : "-";
  }
  if ($("#qualityLast")) {
    $("#qualityLast").textContent =
      q && q.latency_ms != null ? `${q.latency_ms} ms` : "-";
  }
  const degradedChip = $("#qualityDegradedChip");
  if (degradedChip) {
    const isDegraded = !!(degraded || (q && q.degraded));
    degradedChip.hidden = !isDegraded;
    const degText = $("#qualityDegraded");
    if (degText) degText.textContent = isDegraded ? "Yes" : "No";
  }
}

let lastAnnouncedStatus = "";

function finiteOrNull(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fmtHostWifiBand(band, channel) {
  const raw = band == null || band === "" ? "" : String(band).trim();
  const ghz = raw ? (/ghz/i.test(raw) ? raw : `${raw} GHz`) : "";
  const ch = finiteOrNull(channel);
  const chBit = ch != null ? `ch ${Math.round(ch)}` : "";
  return [ghz, chBit].filter(Boolean).join(" · ");
}

function fmtRouterClients(ow) {
  const n = Number(ow && ow.client_count) || 0;
  const bits = [String(n)];
  const med = finiteOrNull(ow && ow.median_rssi);
  const weak = finiteOrNull(ow && ow.weakest_rssi);
  if (med != null && weak != null && med !== weak) {
    bits.push(`med ${Math.round(med)}`, `weak ${Math.round(weak)}`);
  } else if (weak != null) {
    bits.push(`${Math.round(weak)} dBm`);
  } else if (med != null) {
    bits.push(`${Math.round(med)} dBm`);
  }
  return bits.join(" · ");
}

function setChipDash(id, text) {
  const el = $(id.startsWith("#") ? id : `#${id}`);
  if (el) el.textContent = text == null || text === "" ? "-" : String(text);
}

function paintRouterOverviewWifi(ow) {
  const block = $("#wifiOverviewRouter");
  const has =
    ow &&
    (ow.ssid ||
      ow.client_count ||
      finiteOrNull(ow.rssi) != null ||
      finiteOrNull(ow.signal_pct) != null ||
      finiteOrNull(ow.weakest_rssi) != null ||
      finiteOrNull(ow.median_rssi) != null);
  if (block) block.hidden = !has;
  if (!has) return;

  const thisPc = !!ow.this_pc_on_wifi;
  setChipDash("wifiRouterSsid", ow.ssid);
  const rssiNum = finiteOrNull(ow.rssi);
  const rssiChip = $("#wifiRouterRssiChip");
  if (rssiChip) rssiChip.hidden = !(thisPc && rssiNum != null);
  setChipDash("wifiRouterRssi", thisPc && rssiNum != null ? `${Math.round(rssiNum)} dBm` : "-");

  const pctNum = finiteOrNull(ow.signal_pct);
  const signalChip = $("#wifiRouterSignalChip");
  if (signalChip) {
    signalChip.hidden = !(thisPc && pctNum != null);
    signalChip.dataset.tip = rssiNum != null ? "router-signal" : "router-signal-nodbm";
  }
  setChipDash("wifiRouterSignal", thisPc && pctNum != null ? `${Math.round(pctNum)}%` : "-");

  const bandText = thisPc ? fmtHostWifiBand(ow.band, null) : "";
  const bandChip = $("#wifiRouterBandChip");
  if (bandChip) bandChip.hidden = !bandText;
  setChipDash("wifiRouterBand", bandText);

  const clientsChip = $("#adapterClientsChip");
  const showClients = !!(ow.client_count > 0 || finiteOrNull(ow.weakest_rssi) != null);
  if (clientsChip) clientsChip.hidden = !showClients;
  setChipDash("adapterClients", showClients ? fmtRouterClients(ow) : "-");
}

function paintHostRadio(a) {
  const wifi = !!(a && a.type === "wifi");
  const ssid = wifi && a.ssid ? a.ssid : "";
  setChipDash("adapterSsid", ssid);
  setChipDash("adapterBssid", wifi && a.bssid ? a.bssid : "");
  setChipDash("adapterState", wifi && a.state ? a.state : "");
  setChipDash("adapterBand", wifi ? fmtHostWifiBand(a.band, a.channel) : "");
  const rssiNum = wifi ? finiteOrNull(a.rssi) : null;
  const pctNum = wifi ? finiteOrNull(a.signal) : null;
  setChipDash("adapterRssi", rssiNum != null ? `${Math.round(rssiNum)} dBm` : "");
  setChipDash("adapterSignal", pctNum != null ? `${Math.round(pctNum)}%` : "");
  const signalChip = $("#adapterSignalChip");
  if (signalChip) signalChip.dataset.tip = rssiNum != null ? "adapter-signal" : "adapter-signal-nodbm";
  const tx = wifi ? finiteOrNull(a.tx_mbps) : null;
  const rx = wifi ? finiteOrNull(a.rx_mbps) : null;
  const rateText =
    tx != null || rx != null
      ? `${tx != null ? Math.round(tx) : "-"} / ${rx != null ? Math.round(rx) : "-"} Mbps`
      : "";
  setChipDash("adapterRate", rateText);
  setChipDash("adapterRadio", wifi && a.radio_type ? a.radio_type : "");
  setChipDash("adapterAuth", wifi && a.auth ? a.auth : "");
  setChipDash("adapterCipher", wifi && a.cipher ? a.cipher : "");
  return wifi && !!(ssid || a.bssid || a.state || rssiNum != null || pctNum != null);
}

function paintAdapterLine(s) {
  const adapterEl = $("#adapterLine");
  const a = s && s.adapter;
  const viewConn = $("#viewConnectionsLink");
  if (!a || !a.name) {
    if (adapterEl) adapterEl.hidden = true;
    if (viewConn) viewConn.hidden = true;
  } else {
    if (adapterEl) adapterEl.hidden = false;
    if (viewConn) viewConn.hidden = false;
    const wifi = a.type === "wifi";
    const kind = wifi ? "Wi‑Fi" : a.type === "ethernet" ? "Ethernet" : "Adapter";
    const kindChip = $("#adapterKindChip");
    if (kindChip) {
      kindChip.dataset.tip = wifi ? "adapter-wifi" : a.type === "ethernet" ? "adapter-ethernet" : "adapter-kind";
    }
    if ($("#adapterKindLabel")) $("#adapterKindLabel").textContent = kind;
    if ($("#adapterName")) $("#adapterName").textContent = a.name;
  }
  paintWifiOverview(s);
}

function paintWifiOverview(s) {
  const a = s && s.adapter;
  const wifi = !!(a && a.type === "wifi");
  const ow = s && s.overview_wifi;
  const hasHost = paintHostRadio(wifi ? a : null);
  paintRouterOverviewWifi(ow);
  const meta = $("#wifiOverviewMeta");
  if (meta) {
    meta.textContent = wifi
      ? a.ssid
        ? `Associated · ${a.ssid}`
        : "Wi-Fi adapter · no SSID yet"
      : a && a.type === "ethernet"
        ? "This PC is on Ethernet"
        : "Waiting for adapter";
  }
  const empty = $("#wifiOverviewEmpty");
  const routerOn = $("#wifiOverviewRouter") && !$("#wifiOverviewRouter").hidden;
  if (empty) empty.hidden = !!(hasHost || routerOn);
}

function paintWifiVerdict(s) {
  const chip = $("#wifiVerdictChip");
  if (!chip) return;
  const v = s && s.wifi_verdict;
  const code = v && v.code ? String(v.code) : "unknown";
  const label = (v && v.label) || "Unknown";
  const evidence = Array.isArray(v && v.evidence) && v.evidence.length
    ? v.evidence.join(" ")
    : "ISP-up is unproven without router poll or other devices staying online.";
  chip.hidden = false;
  chip.classList.remove("code-this_pc_wifi", "code-isp", "code-sleep", "code-unknown");
  chip.classList.add(`code-${code}`);
  chip.title = evidence;
  chip.dataset.tipText = evidence || LAYER_TIPS["wifi-verdict"].meaning;
  if ($("#wifiVerdict")) $("#wifiVerdict").textContent = label;
  const evEl = $("#wifiVerdictEvidence");
  if (evEl) evEl.textContent = evidence;
}

function paintStatus(s) {
  if (!s) return;
  if (!paintLayerPills(s, "has-tip")) {
    setPill($("#pillLan"), `LAN ${s.lan_ok === true ? "UP" : s.lan_ok === false ? "DOWN" : "-"}`, s.lan_ok);
    if (s.lan_ok === false) {
      $("#pillWan").textContent = `WAN ${s.wan_ok === true ? "UP" : "DOWN"}`;
      $("#pillWan").className = "pill has-tip " + (s.wan_ok ? "pill-ok" : "pill-amber");
    } else {
      setPill($("#pillWan"), `WAN ${s.wan_ok === true ? "UP" : s.wan_ok === false ? "DOWN" : "-"}`, s.wan_ok);
    }
    if ($("#pillDns")) {
      if (s.lan_ok !== true || s.wan_ok !== true) {
        $("#pillDns").textContent = "DNS -";
        $("#pillDns").className = "pill pill-unknown has-tip";
      } else {
        setPill($("#pillDns"), `DNS ${s.dns_ok === true ? "UP" : s.dns_ok === false ? "DOWN" : "-"}`, s.dns_ok);
      }
    }
    if ($("#pillHttp")) {
      if (s.lan_ok !== true || s.wan_ok !== true || s.dns_ok !== true) {
        $("#pillHttp").textContent = "HTTP -";
        $("#pillHttp").className = "pill pill-unknown has-tip";
      } else {
        setPill($("#pillHttp"), `HTTP ${s.http_ok === true ? "UP" : s.http_ok === false ? "DOWN" : "-"}`, s.http_ok);
      }
    }
  }
  const bits = [];
  if (s.gateway) bits.push(`gw ${s.gateway}`);
  if (s.latency_ms != null) bits.push(`${Math.round(s.latency_ms)} ms`);
  if (s.paused) bits.push("PAUSED");
  else if (s.probe_suppressed) bits.push("SPEEDTEST");
  if (s.failure_domain) bits.push(String(s.failure_domain).toUpperCase());
  if (s.lan_method) bits.push(s.lan_method);
  $("#metaLine").textContent = bits.join(" · ");
  $("#openCount").textContent = String((s.open_outages || []).length);
  if ($("#heroGateway")) $("#heroGateway").textContent = s.gateway || "-";
  if ($("#heroLatency")) {
    $("#heroLatency").textContent = s.latency_ms != null ? `${Math.round(s.latency_ms)} ms` : "-";
  }

  const stale = $("#staleBanner");
  if (stale) stale.hidden = !s.monitor_stale;

  paintQuality(s.quality, s.degraded);

  paintAdapterLine(s);
  paintWifiVerdict(s);
  scheduleHostWifiSpark(s);

  const title = s.status_title != null ? s.status_title : "All clear";
  const sub = s.status_sub != null ? s.status_sub : "LAN, WAN, DNS, and HTTP path OK";
  if ($("#statusTitle")) $("#statusTitle").textContent = title;
  if ($("#statusSub")) $("#statusSub").textContent = sub;
  const announcement = `${title}. ${sub}`;
  if (announcement !== lastAnnouncedStatus) {
    const live = $("#statusAnnouncement");
    if (live) live.textContent = announcement;
    lastAnnouncedStatus = announcement;
  }

  const pausedBox = $("#settingsPaused");
  if (pausedBox && document.activeElement !== pausedBox) {
    pausedBox.checked = !!s.paused;
  }

  if ($("#uptimeStreak") && (s.in_outage != null || s.uptime_streak_s != null)) {
    $("#uptimeStreak").textContent = s.in_outage
      ? "In outage"
      : fmtDuration((s.uptime_streak_s || 0) * 1000);
    if ($("#uptimeSub")) {
      $("#uptimeSub").textContent = s.in_outage ? "Recovery pending" : "Since last recovery";
    }
  }

  const logo = $(".logo");
  if (logo) {
    // Color is decorative; text status lives in pills + statusTitle (not color-only).
    logo.setAttribute("aria-label", `Status: ${title}`);
    if (s.probe_suppressed) {
      logo.style.background = "var(--blue)";
      logo.style.boxShadow = "0 0 0 3px rgba(91,159,212,0.3)";
    } else if (s.monitor_stale) {
      logo.style.background = "var(--amber)";
      logo.style.boxShadow = "0 0 0 3px rgba(230,180,80,0.3)";
    } else if (s.lan_ok === false) {
      logo.style.background = "var(--red)";
      logo.style.boxShadow = "0 0 0 3px rgba(240,113,120,0.3)";
    } else if (s.wan_ok === false || s.dns_ok === false || s.http_ok === false) {
      logo.style.background = "var(--amber)";
      logo.style.boxShadow = "0 0 0 3px rgba(230,180,80,0.3)";
    } else if (s.lan_ok && s.wan_ok && s.dns_ok !== false && s.http_ok !== false) {
      logo.style.background = "var(--green)";
      logo.style.boxShadow = "0 0 0 3px rgba(62,207,142,0.25)";
    }
  }
  paintOverviewTips(s);
}

function layerPillTip(s, layer) {
  if (s.layer_tips && s.layer_tips[layer]) return s.layer_tips[layer];
  const okKey = `${layer}_ok`;
  const ok = s[okKey];
  const state = ok === true ? "UP" : ok === false ? "DOWN" : "unknown";
  const bits = [LAYER_TIPS[layer]?.meaning || layer, `State: ${state}`];
  if (s.latency_ms != null) bits.push(`Combined latency: ${Math.round(s.latency_ms)} ms (not per-layer)`);
  if (s.failure_domain) bits.push(`Failure domain: ${s.failure_domain}`);
  if (s.last_probe_at) bits.push(`Last probe: ${fmtTs(s.last_probe_at)}`);
  if (layer === "http") {
    if (s.http_cert_days == null) bits.push("TLS: N/A (HTTP URL or no peer cert)");
    else bits.push(`TLS cert: ${s.http_cert_days} day(s) remaining`);
  }
  return bits.join(" · ");
}

function paintOverviewTips(s) {
  if (!s) return;
  for (const layer of ["lan", "wan", "dns", "http"]) {
    const el = $(`#pill${layer[0].toUpperCase()}${layer.slice(1)}`);
    if (el) el.setAttribute("data-tip-text", layerPillTip(s, layer));
  }
  const certChip = $("#httpCertChip");
  const certVal = $("#httpCertDays");
  if (certChip && certVal) {
    const formatted = formatHttpCertDays(s.http_cert_days, s.http_url);
    certVal.textContent = /^\d+$/.test(formatted) ? `${formatted}d` : formatted;
    certChip.hidden = false;
  }
  bindTooltips($("#liveStatus"));
  bindTooltips($("#qualityStrip"));
  bindTooltips($("#statusHero"));
  bindTooltips($("#panel-overview"));
}

function observedWindowLabel(sum) {
  const since = sum?.observe_since ?? sum?.observeSince ?? sum?.first_probe_at ?? null;
  if (since == null) return { honest30: false, label: "Observed", days: null };
  const days = (Date.now() / 1000 - Number(since)) / 86400;
  if (days >= 30) return { honest30: true, label: "30d", days: 30 };
  return { honest30: false, label: `${Math.max(1, Math.floor(days))}d observed`, days: Math.max(1, Math.floor(days)) };
}

function paintUptimeBar30(sum) {
  const bar = $("#uptimeBar30");
  const title = $("#uptimeBar30Title");
  const cap = $("#uptimeBar30Caption");
  const meta = $("#uptimeBar30Meta");
  const labelEl = $("#stat30dLabel");
  if (!sum) return;
  const w = sum.windows?.["30d"]?.all || sum.windows?.["30d"];
  const barInfo = sum.uptime_bar;
  const win = barInfo
    ? {
        honest30: barInfo.pct_label === "30d",
        label: barInfo.pct_label === "30d" ? "30d" : `${barInfo.pct_label} observed`,
      }
    : observedWindowLabel(sum);
  if (labelEl) labelEl.textContent = `${win.label} downtime`;
  if (title) title.textContent = `Uptime (${win.label})`;
  if ($("#down30") && w) {
    $("#down30").textContent = fmtDuration(w.downtime_ms);
    if ($("#down30pct")) {
      const up = w.downtime_pct != null ? (100 - Number(w.downtime_pct)).toFixed(1) : "-";
      $("#down30pct").textContent = `${w.downtime_pct}% down · ${up}% up · ${w.count || 0} events`;
    }
    if ($("#split30") && sum.windows?.["30d"]) renderSplit($("#split30"), sum.windows["30d"]);
  }
  const retention = barInfo?.probe_retention_days ?? sum.probe_retention_days ?? 14;
  if ($("#sparkChartCaption")) {
    $("#sparkChartCaption").textContent =
      `24 hourly outage seconds — not a ${retention}d probe chart, not 30d.`;
  }
  const buckets = sum.daily_outage_30d || sum.uptime_bar_30d || sum.bar_30d;
  if (bar && Array.isArray(buckets) && buckets.length && win.honest30) {
    bar.innerHTML = buckets.map((b) => {
      const sec = Number(b.downtime_s ?? b.down_s ?? b ?? 0);
      const cls = sec <= 0 ? "up" : sec < 3600 ? "partial" : "down";
      const tip = `${b.label || b.day || ""} · ${Math.round(sec)}s downtime`;
      return `<span class="uptime-bar-seg ${cls} has-tip" tabindex="0" data-tip-text="${escapeHtml(tip)}"></span>`;
    }).join("");
    bar.style.gridTemplateColumns = `repeat(${buckets.length}, 1fr)`;
    bar.style.display = "grid";
    if (cap) cap.textContent = "Daily outage overlap (30d).";
    bindTooltips(bar);
  } else if (bar && w && w.downtime_pct != null) {
    const down = Math.max(0, Math.min(100, Number(w.downtime_pct)));
    bar.style.display = "flex";
    bar.innerHTML =
      `<span class="uptime-bar-seg down has-tip" tabindex="0" style="flex:${down}" data-tip-text="${escapeHtml(`${down}% downtime (${win.label})`)}"></span>` +
      `<span class="uptime-bar-seg up has-tip" tabindex="0" style="flex:${(100 - down).toFixed(1)}" data-tip-text="${escapeHtml(`${(100 - down).toFixed(1)}% uptime (${win.label})`)}"></span>`;
    if (cap) {
      cap.textContent = win.honest30
        ? "Outage overlap % for 30d (not probe history)."
        : `Outage overlap % for ${win.label} — not labeled 30d until observed ≥ 30d.`;
    }
    bindTooltips(bar);
  }
  if (meta && w) meta.textContent = `${w.count || 0} events · ${win.label}`;
}

let lastGoodStatus = null;

async function refreshStatus() {
  try {
    const s = await api("/api/status");
    if (!s) return; // don't clobber a good paint with a null IPC result
    lastGoodStatus = s;
    paintStatus(s);
    if (s.db_degraded && $("#metaLine")) {
      const cur = $("#metaLine").textContent || "";
      if (!/db sync/i.test(cur)) {
        $("#metaLine").textContent = cur ? `${cur} · db sync delayed` : "db sync delayed";
      }
    }
  } catch (e) {
    // Keep the last good connectivity paint. A transient DB/IPC failure does not mean the network is down.
    if (lastGoodStatus) {
      if ($("#metaLine")) {
        const cur = $("#metaLine").textContent || "";
        if (!/sync delayed/i.test(cur)) {
          $("#metaLine").textContent = cur ? `${cur} · sync delayed` : "sync delayed";
        }
      }
      return;
    }
    $("#metaLine").textContent = "status unavailable";
    if ($("#statusTitle")) $("#statusTitle").textContent = "Status unavailable";
    if ($("#statusAnnouncement")) $("#statusAnnouncement").textContent = "Status unavailable";
  }
}

let lastGoodSummary = null;

async function refreshMonitors() {
  try {
    const data = await api("/api/monitors/status");
    paintMonitors(data);
  } catch (e) {
    console.error("monitors refresh failed", e);
  }
}

function paintMonitors(data) {
  const tbody = $("#monitorsBody");
  if (!tbody) return;
  const monitors = Array.isArray(data?.monitors) ? data.monitors : [];
  const status = Array.isArray(data?.status) ? data.status : [];
  tbody.innerHTML = "";
  if (!monitors.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="5" class="muted">No custom monitors configured. Add them in Settings.</td>`;
    tbody.appendChild(tr);
    return;
  }
  for (const m of monitors) {
    const st = status.find((x) => x.id === m.id) || {};
    const target = m.type === "http" ? (m.url || m.host) : `${m.host || "-"}${m.type === "tcp" ? ":" + (m.port || "") : ""}`;
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${escapeHtml(m.name || m.id)}</td>
      <td>${escapeHtml(m.type || "?")}</td>
      <td>${escapeHtml(target)}</td>
      <td>${escapeHtml(String(m.interval_s || 60))}s</td>
      <td>${st.lastOk === true ? '<span class="pill pill-ok">up</span>' : st.lastOk === false ? '<span class="pill pill-down">down</span>' : '<span class="muted">-</span>'}</td>`;
    tbody.appendChild(tr);
  }
}

async function refreshSummary() {
  try {
    const sum = await api("/api/summary");
    lastGoodSummary = sum;
    $("#uptimeStreak").textContent = sum.in_outage
      ? "In outage"
      : fmtDuration(sum.uptime_streak_s * 1000);
    if ($("#uptimeSub")) {
      $("#uptimeSub").textContent = sum.in_outage ? "Recovery pending" : "Since last recovery";
    }
    const w24 = sum.windows["24h"].all;
    const w7 = sum.windows["7d"].all;
    $("#down24").textContent = fmtDuration(w24.downtime_ms);
    $("#down24pct").textContent = `${w24.downtime_pct}% · ${w24.count} events`;
    $("#down7").textContent = fmtDuration(w7.downtime_ms);
    $("#down7pct").textContent = `${w7.downtime_pct}% · ${w7.count} events`;
    renderSplit($("#split24"), sum.windows["24h"]);
    renderSplit($("#split7"), sum.windows["7d"]);
    if ($("#events7")) {
      $("#events7").textContent = String(w7.count);
      const w = sum.windows["7d"];
      const bits = ["lan", "wan", "dns", "http"]
        .map((k) => `${w[k]?.count || 0} ${k.toUpperCase()}`)
        .join(" · ");
      $("#events7sub").textContent = bits;
    }
    renderTimeline($("#timeline24"), sum.timeline_24h || []);
    if ($("#timelineMeta")) {
      $("#timelineMeta").textContent = `${(sum.timeline_24h || []).length} events`;
    }
    ensureSpark(sum.sparkline_24h || []);
    ensureLatency(sum.latency_spark_6h || []);
    // Patterns charts only when that tab is visible (see remountPatternsCharts / ensureHour).
    if (patternsPanelVisible()) {
      ensureHour(sum.by_hour || []);
      ensureDow(sum.by_dow || []);
      paintPatternsSummary(sum, null);
    }
    if ($("#recentBody")) {
      renderOutageRows($("#recentBody"), sum.recent_outages || [], { showEnded: false });
      bindOutageRowTips($("#recentBody"));
      if ($("#recentMeta")) {
        $("#recentMeta").textContent = `${(sum.recent_outages || []).length} latest`;
      }
    }
    paintProvider(sum.provider);
    paintUptimeBar30(sum);
    lastPatternsSum = sum;
    return sum;
  } catch (e) {
    console.error(e);
    if (lastGoodSummary) {
      if ($("#timelineMeta")) $("#timelineMeta").textContent = "Summary refresh delayed";
      return lastGoodSummary;
    }
    const timeline = $("#timeline24");
    if (timeline) {
      timeline.innerHTML = `<div class="timeline-empty empty-state state-error">
        <p class="empty-state-title">Summary unavailable</p>
        <p class="empty-state-body">Live monitoring continues. Reopen Overview to retry.</p>
      </div>`;
    }
    if ($("#timelineMeta")) $("#timelineMeta").textContent = "Load failed";
    return null;
  }
}

function refreshHistoryToNow() {
  const form = $("#historyFilters");
  if (!form || !form.to) return;
  form.to.value = toLocalInputValue(Date.now() / 1000);
}

async function refreshHistory() {
  const form = $("#historyFilters");
  const meta = $("#historyMeta");
  const tbody = $("#outageBody");
  const table = tbody?.closest("table");
  const applyBtn = form?.querySelector('button[type="submit"]');
  const fd = new FormData(form);
  const params = new URLSearchParams();
  const from = localInputToTs(fd.get("from"));
  const to = localInputToTs(fd.get("to"));
  if (from != null) params.set("from", String(from));
  if (to != null) params.set("to", String(to));
  const type = fd.get("type");
  if (type && type !== "all") params.set("type", type);
  const minS = fd.get("min_s");
  if (minS) params.set("min_ms", String(Number(minS) * 1000));
  params.set("sort", fd.get("sort") || "started_at");
  params.set("dir", fd.get("dir") || "DESC");
  params.set("limit", String(HISTORY_ROW_LIMIT));
  if (meta) meta.textContent = "Loading…";
  if (tbody) tbody.innerHTML = `<tr><td colspan="6" class="muted">Loading…</td></tr>`;
  if (table) table.setAttribute("aria-busy", "true");
  if (applyBtn) applyBtn.disabled = true;
  try {
    const data = await api(`/api/outages?${params}`);
    const rows = data.outages || [];
    renderOutageRows(tbody, rows, {
      editableNotes: true,
      expandable: true,
      emptyTitle: "No outages",
      emptyMsg: "No outages in this range. Try widening From/To or clearing filters.",
      emptyActionHtml: '<button type="button" class="btn btn-secondary btn-sm" data-trigger-click="historyReset">Reset to Last 7 days</button>',
    });
    if (meta) {
      const capped = rows.length >= HISTORY_ROW_LIMIT ? ` (showing first ${HISTORY_ROW_LIMIT})` : "";
      meta.textContent = `${rows.length} outage${rows.length === 1 ? "" : "s"}${capped}`;
    }
  } catch (e) {
    console.error(e);
    if (tbody) {
      tbody.innerHTML = emptyStateHtml(
        6,
        "Load failed",
        "Could not load history. Try Apply again."
      );
    }
    if (meta) meta.textContent = "Load failed";
  } finally {
    if (table) table.removeAttribute("aria-busy");
    if (applyBtn) applyBtn.disabled = false;
  }
}

const DOW_NAMES = [
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
];

function peakIndex(arr) {
  let best = 0;
  let bestV = -1;
  for (let i = 0; i < (arr || []).length; i++) {
    const v = Number(arr[i]) || 0;
    if (v > bestV) {
      bestV = v;
      best = i;
    }
  }
  return { index: best, value: bestV };
}

function buildPatternsNarrative(sum, longestRows) {
  const byHour = sum?.by_hour || [];
  const byDow = sum?.by_dow || [];
  const total = byHour.reduce((a, b) => a + (Number(b) || 0), 0);
  if (!total) {
    return "Over the last 30 days there were no recorded outage starts while this tracker was watching. That usually means the path stayed up during observation. If a technician is investigating a report from outside this window, confirm monitoring was running at that time.";
  }
  const hourPeak = peakIndex(byHour);
  const dowPeak = peakIndex(byDow);
  const hourLabel = `${String(hourPeak.index).padStart(2, "0")}:00`;
  const nextHour = `${String((hourPeak.index + 1) % 24).padStart(2, "0")}:00`;
  const layerLabels = {
    lan: "local network / gateway (LAN)",
    wan: "internet path past the gateway (WAN)",
    dns: "name resolution (DNS)",
    http: "web connectivity (HTTP)",
  };
  const w7 = sum?.windows?.["7d"] || {};
  const typeBits = ["lan", "wan", "dns", "http"]
    .map((k) => ({ k, c: w7[k]?.count || 0 }))
    .filter((x) => x.c > 0)
    .sort((a, b) => b.c - a.c);
  let domainBit = "";
  if (typeBits.length) {
    const lead = typeBits[0];
    domainBit = ` In the last 7 days, failures most often looked like ${layerLabels[lead.k]} (${lead.c} event${lead.c === 1 ? "" : "s"}).`;
    if (typeBits.length > 1) {
      domainBit += ` Also seen: ${typeBits.slice(1).map((t) => `${t.c} ${t.k.toUpperCase()}`).join(", ")}.`;
    }
  }
  const top = (longestRows || [])[0];
  let longestBit = "";
  if (top) {
    const open = top.ended_at == null;
    const durMs =
      top.duration_ms != null
        ? top.duration_ms
        : open
          ? Math.floor((Date.now() / 1000 - top.started_at) * 1000)
          : null;
    const dur = durMs != null ? fmtDuration(durMs) : "unknown length";
    longestBit = ` The longest outage in the table below is ${String(top.type || "?").toUpperCase()}, about ${dur}${open ? " and still open" : ""}.`;
  }
  return `Over the last 30 days this tracker recorded ${total} outage start${total === 1 ? "" : "s"}. They clustered most often around ${hourLabel}-${nextHour} local time, and more often on ${DOW_NAMES[dowPeak.index]}s than other days.${domainBit}${longestBit} Share this with a visiting technician: timing peaks and the layer that fails first usually separate a local Wi-Fi issue from an ISP or DNS problem.`;
}

function paintPatternsSummary(sum, longestRows) {
  const el = $("#patternsSummary");
  if (!el) return;
  el.textContent = buildPatternsNarrative(sum || lastPatternsSum, longestRows);
}

async function refreshLongest() {
  const form = $("#patternsFilters");
  const tbody = $("#longestBody");
  if (!tbody) return;
  const table = tbody.closest("table");
  const applyBtn = form?.querySelector('button[type="submit"]');
  const now = Date.now() / 1000;
  const params = new URLSearchParams();
  params.set("from", String(now - 30 * 86400));
  params.set("to", String(now));
  params.set("limit", "50");
  if (form) {
    const fd = new FormData(form);
    const type = fd.get("type");
    if (type && type !== "all") params.set("type", type);
    params.set("sort", fd.get("sort") || "duration");
    params.set("dir", fd.get("dir") || "DESC");
  } else {
    params.set("sort", "duration");
    params.set("dir", "DESC");
  }
  tbody.innerHTML = `<tr><td colspan="4" class="muted">Loading...</td></tr>`;
  if (table) table.setAttribute("aria-busy", "true");
  if (applyBtn) applyBtn.disabled = true;
  try {
    const data = await api(`/api/outages?${params}`);
    const rows = data.outages || [];
    renderOutageRows(tbody, rows, {
      showEnded: false,
      editableNotes: true,
      emptyMsg: "No outages in the last 30 days for this filter",
    });
    if ($("#longestMeta")) {
      $("#longestMeta").textContent = `${rows.length} shown`;
    }
    paintPatternsSummary(lastPatternsSum, rows);
  } catch (e) {
    console.error(e);
    tbody.innerHTML = emptyStateHtml(4, "Load failed", "Could not load outage patterns. Try Apply again.");
    paintPatternsSummary(lastPatternsSum, []);
  } finally {
    if (table) table.removeAttribute("aria-busy");
    if (applyBtn) applyBtn.disabled = false;
  }
}

function renderSystemLogRows(tbody, rows) {
  tbody.innerHTML = (rows || []).map((g) => {
    const open = g.ended_at == null;
    const dur = g.duration_ms != null
      ? g.duration_ms
      : Math.floor((Date.now() / 1000 - g.started_at) * 1000);
    return `<tr class="${open ? "open-row" : ""}">
      <td>${fmtTs(g.started_at)}</td>
      <td>${open ? "ongoing" : fmtTs(g.ended_at)}</td>
      <td class="dur">${fmtDuration(dur)}${open ? "…" : ""}</td>
      <td>${escapeHtml(g.source || "")}</td>
      <td>${g.reason ? escapeHtml(g.reason) : ""}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="5" class="muted">No OS-logged gaps in this range</td></tr>`;
  bindLogRowTips(tbody);
}

function bindLogRowTips(tbody) {
  if (!tbody) return;
  tbody.querySelectorAll("tr").forEach((tr) => {
    const tds = tr.querySelectorAll("td");
    if (tds.length < 5) return;
    const src = (tds[3].textContent || "").trim();
    const reason = (tds[4].textContent || "").trim();
    tds[3].classList.add("has-tip");
    tds[3].tabIndex = 0;
    tds[3].setAttribute("data-tip-text", src ? `Event Log source: ${src}` : "OS source unavailable.");
    tds[4].classList.add("has-tip");
    tds[4].tabIndex = 0;
    tds[4].setAttribute("data-tip-text", reason ? `OS reason: ${reason}` : "No reason string. Probe History is authoritative for ISP path.");
  });
  bindTooltips(tbody);
}

async function refreshSystemLogs({ refresh = false } = {}) {
  const form = $("#systemLogsFilters");
  if (!form) return;
  const fd = new FormData(form);
  const params = new URLSearchParams();
  const from = localInputToTs(fd.get("from"));
  const to = localInputToTs(fd.get("to"));
  if (from != null) params.set("from", String(from));
  if (to != null) params.set("to", String(to));
  const minS = fd.get("min_s");
  if (minS) params.set("min_ms", String(Number(minS) * 1000));
  const meta = $("#systemLogsMeta");
  const applyBtn = $("#systemLogsApply");
  const refreshBtn = $("#systemLogsRefresh");
  const tbody = $("#systemLogsBody");
  const table = tbody?.closest("table");
  meta.textContent = refresh ? "Scanning Windows logs..." : "Loading...";
  if (tbody) tbody.innerHTML = `<tr><td colspan="5" class="muted">Loading...</td></tr>`;
  if (table) table.setAttribute("aria-busy", "true");
  if (applyBtn) applyBtn.disabled = true;
  if (refreshBtn) refreshBtn.disabled = true;
  try {
    const path = refresh
      ? `/api/system-logs/scan?${params}`
      : `/api/system-logs?${params}`;
    const data = await api(path);
    renderSystemLogRows($("#systemLogsBody"), data.gaps || []);
    const bits = [`${data.count || 0} gaps`];
    if (data.event_count != null) bits.push(`${data.event_count} events`);
    if (data.cached) bits.push("cached");
    if (data.scanned_at) bits.push(`scanned ${fmtTs(data.scanned_at)}`);
    meta.textContent = bits.join(" · ");
    if (data.warnings && data.warnings.length) {
      meta.textContent += ` · ${data.warnings[0]}`;
    }
  } catch (e) {
    console.error(e);
    $("#systemLogsBody").innerHTML =
      `<tr><td colspan="5" class="muted state-error">Scan failed: ${escapeHtml(e.message || e)}</td></tr>`;
    meta.textContent = "Scan failed";
  } finally {
    if (table) table.removeAttribute("aria-busy");
    if (applyBtn) applyBtn.disabled = false;
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

const CONN_AUTO_REFRESH_MS = 45000;

function stopConnAutoRefresh() {
  if (connAutoRefreshTimer) {
    clearInterval(connAutoRefreshTimer);
    connAutoRefreshTimer = null;
  }
}

function syncConnAutoRefresh() {
  stopConnAutoRefresh();
  const panel = $("#panel-connections");
  const auto = $("#connAutoRefresh");
  if (!panel || panel.hidden || connView !== "connections") return;
  if (!auto || !auto.checked) return;
  connAutoRefreshTimer = setInterval(() => refreshConnectionsPanel(), CONN_AUTO_REFRESH_MS);
}

function stopSniffPoll() {
  if (sniffPollTimer) {
    clearInterval(sniffPollTimer);
    sniffPollTimer = null;
  }
}

function setConnView(view) {
  const allowed = new Set(["devices", "connections", "usage", "topology", "traceroute", "sniffer", "scan"]);
  const prev = connView;
  connView = allowed.has(view) ? view : "devices";
  if (document.documentElement.dataset.uiMode === "simple" && connView !== "devices") {
    connView = "devices";
  }
  const views = {
    devices: $("#devicesView"),
    connections: $("#connectionsView"),
    usage: $("#usageView"),
    topology: $("#topologyView"),
    traceroute: $("#tracerouteView"),
    sniffer: $("#snifferView"),
    scan: $("#scanView"),
  };
  document.querySelectorAll(".conn-seg .seg-btn").forEach((btn) => {
    const v = btn.getAttribute("data-conn-view") || "";
    btn.classList.toggle("active", v === connView);
  });
  for (const [k, el] of Object.entries(views)) {
    if (el) el.hidden = k !== connView;
  }
  stopConnAutoRefresh();
  if (prev === "sniffer" && connView !== "sniffer") {
    stopSniffPoll();
    api("/api/lan/sniffer/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).catch(() => {});
  }
  if (prev === "topology" && connView !== "topology") {
    api("/api/lan/topology/stop").catch(() => {});
  }
  if (connView === "devices") refreshDevicesPanel();
  else if (connView === "connections") {
    refreshConnectionsPanel();
    syncConnAutoRefresh();
  } else if (connView === "usage") refreshUsagePanel();
  else if (connView === "topology") refreshTopologyPanel();
  else if (connView === "traceroute") refreshTraceroutePanel();
  else if (connView === "sniffer") refreshSnifferPanel();
  else if (connView === "scan") {
    /* idle until run */
  }
}

let traceChartInst = null;
const TRACE_HOP_COLORS = [
  "#3ecf8e",
  "#78add8",
  "#e6b450",
  "#f07178",
  "#b392f0",
  "#56d4dd",
  "#f69d50",
  "#8ddb8c",
];

async function refreshTraceroutePanel() {
  const meta = $("#traceMeta");
  const tbody = $("#traceHopsBody");
  const emptyEl = $("#traceChartEmpty");
  const canvas = $("#traceChart");
  const targetInput = $("#traceTargetInput");
  const rangeSel = $("#traceRangeSelect");
  const hours = Number(rangeSel ? rangeSel.value : 24) || 24;
  const now = Math.floor(Date.now() / 1000);
  const from = now - hours * 3600;
  const target = targetInput ? targetInput.value.trim() : "";
  const params = new URLSearchParams({ from: String(from), to: String(now), limit: "4000" });
  if (target) params.set("target", target);
  if (meta) meta.textContent = "Loading...";
  try {
    const data = await api(`/api/traceroute/history?${params}`);
    const hops = data.hops || [];
    const runs = data.runs || [];
    if (targetInput && !targetInput.value && data.target) {
      targetInput.value = data.target;
    }
    if (meta) {
      const sched = data.status && data.status.interval_min > 0
        ? `Scheduled every ${data.status.interval_min} min`
        : "Scheduled off (manual only)";
      meta.textContent = `${runs.length} run${runs.length === 1 ? "" : "s"} · ${hops.length} hop${hops.length === 1 ? "" : "s"} · ${sched}`;
    }
    if (emptyEl) emptyEl.hidden = runs.length > 0;
    if (canvas && typeof Chart !== "undefined") {
      if (traceChartInst) {
        traceChartInst.destroy();
        traceChartInst = null;
      }
      if (runs.length > 0 && hops.length > 0) {
        const labels = runs.map((t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
        const topHops = hops.slice(0, 8);
        const datasets = topHops.map((h, idx) => {
          const byRun = new Map((h.series || []).map((p) => [p.run_at, p.timeout ? null : p.rtt_ms]));
          const color = TRACE_HOP_COLORS[idx % TRACE_HOP_COLORS.length];
          return {
            label: `Hop ${h.hop} (${h.ip || "*"})`,
            data: runs.map((t) => (byRun.has(t) ? byRun.get(t) : null)),
            borderColor: color,
            backgroundColor: color,
            borderWidth: 1.75,
            pointRadius: 2,
            spanGaps: false,
            tension: 0.2,
          };
        });
        const tickColor = cssVar("--text", "#edf3f8");
        const gridColor = cssVar("--border", "#2c3a4a");
        traceChartInst = new Chart(canvas.getContext("2d"), {
          type: "line",
          data: { labels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: "index", intersect: false },
            plugins: {
              legend: { display: true, position: "bottom", labels: { color: tickColor } },
            },
            scales: {
              x: {
                ticks: { color: tickColor },
                grid: { color: gridColor },
              },
              y: {
                beginAtZero: true,
                ticks: { color: tickColor },
                grid: { color: gridColor },
                title: { display: true, text: "RTT (ms)", color: tickColor },
              },
            },
          },
        });
      }
    }
    if (tbody) {
      if (!hops.length) {
        tbody.innerHTML = emptyStateHtml(
          7,
          "No traceroute hops recorded",
          "Run a traceroute now or enable continuous traceroute in Settings.",
          '<button type="button" class="btn btn-primary btn-sm" data-trigger-click="traceRunNowBtn">Run traceroute now</button>'
        );
      } else {
        tbody.innerHTML = hops
          .map((h) => {
            const minMs = h.min_ms ?? h.min_rtt_ms;
            const maxMs = h.max_ms ?? h.max_rtt_ms;
            const avgMs = h.avg_ms ?? h.avg_rtt_ms;
            const lastMs = h.last_ms ?? h.last_rtt_ms;
            const minMax =
              minMs != null && maxMs != null
                ? `${escapeHtml(String(minMs))} / ${escapeHtml(String(maxMs))} ms`
                : "-";
            return `<tr>
              <td>${escapeHtml(String(h.hop))}</td>
              <td><code>${escapeHtml(String(h.ip || "*"))}</code></td>
              <td>${escapeHtml(String(h.samples))}</td>
              <td>${escapeHtml(String(h.loss_pct))}%</td>
              <td>${avgMs != null ? `${escapeHtml(String(avgMs))} ms` : "-"}</td>
              <td>${minMax}</td>
              <td>${lastMs != null ? `${escapeHtml(String(lastMs))} ms` : "-"}</td>
            </tr>`;
          })
          .join("");
      }
    }
  } catch (err) {
    if (meta) meta.textContent = "Failed to load traceroute history";
  }
}

const DEVICES_COLS = 9;
const WIFI_HOST_SRC = new Set(["host_nic"]);
const WIFI_ROUTER_SRC = new Set(["asus", "asuswrt", "nighthawk", "netgear", "router", "unifi", "omada"]);

let lastLanDevices = [];
let lastRouterHealth = null;
let lastRouterWrites = { enabled: false, setClientBlocked: false, setGuestWifi: false };
let selectedDeviceMac = "";
let hostWifiSparkMac = "";
let hostWifiSparkAt = 0;
let hostWifiSparkSeq = 0;

function macKey(mac) {
  return String(mac || "").toUpperCase().replace(/[^0-9A-F]/g, "");
}

function normalizeMac(mac) {
  const hex = macKey(mac);
  if (hex.length !== 12) return String(mac || "").toUpperCase();
  return hex.replace(/../g, (b) => `${b}:`).slice(0, -1);
}

function wifiBandLabel(band) {
  if (band == null || band === "") return "";
  const b = String(band).trim().toLowerCase();
  if (/^(0|eth|ethernet|wired|lan|no)$/.test(b) || b === "iswl=0") return "Ethernet";
  if (b === "2.4" || b === "2" || /2\.4/.test(b)) return "2.4 GHz";
  if (b === "6" || /^6/.test(b)) return "6 GHz";
  if (b === "5" || /^5/.test(b)) return "5 GHz";
  return String(band);
}

function wifiCellText(d) {
  const band = wifiBandLabel(d.wifi_band);
  if (band === "Ethernet") return "Ethernet";
  const rssi = d.wifi_rssi;
  const pct = d.wifi_signal_pct;
  let sig = "";
  if (rssi != null && rssi !== "" && Number.isFinite(Number(rssi))) sig = `${Math.round(Number(rssi))} dBm`;
  else if (pct != null && pct !== "" && Number.isFinite(Number(pct))) sig = `${Math.round(Number(pct))}%`;
  if (band && sig) return `${band} · ${sig}`;
  if (band) return band;
  if (sig) return sig;
  return "—";
}

function wifiCellTip(d) {
  const bits = [wifiCellText(d)];
  if (d.wifi_ssid) bits.push(`SSID ${d.wifi_ssid}`);
  if (d.wifi_node_mac) bits.push(`AP ${d.wifi_node_mac}`);
  if (d.last_wifi_at) bits.push(`RF ${fmtTs(d.last_wifi_at)}`);
  bits.push("Click the row for 24h history.");
  return bits.filter(Boolean).join(" · ");
}

function routerPollErrorCopy(rh) {
  if (!rh) return "";
  const err = String(rh.error || "");
  if (!err) return "";
  const vendor = String(rh.vendor || "").toLowerCase();
  const low = err.toLowerCase();
  const isNg =
    vendor.includes("nighthawk") ||
    vendor.includes("netgear") ||
    /soap|nighthawk|netgear/.test(low);
  const isAsus =
    vendor.includes("asus") || vendor === "asuswrt" || /asus|nonce|https/.test(low);
  if (isNg) {
    if (/404/.test(err)) return "SOAP 404 — this method may be missing. Try port 80; ISP firmware may disable SOAP.";
    if (/port\s*80|try port/.test(low)) return "Try port 80. ISP firmware may disable SOAP.";
    if (/disabled|isp/.test(low)) return "ISP firmware may disable SOAP.";
    return "Nighthawk SOAP failed. Try port 80; ISP firmware may disable SOAP.";
  }
  if (isAsus) {
    if (/nonce/.test(low)) return "ASUS login nonce failed. Check username/password and HTTPS.";
    if (/https|tls|cert/.test(low)) return "ASUS HTTPS error. Login/nonce may fail on some firmware.";
    if (/login|auth|401|403/.test(low)) {
      return "ASUS login failed. Check credentials; some firmware need HTTPS or reject the session nonce.";
    }
    return "ASUS login/nonce/HTTPS failed.";
  }
  return err;
}

function fmtMemPair(used, total) {
  if (used == null && total == null) return "—";
  const looksBytes = (total != null && Number(total) > 4096) || (used != null && Number(used) > 4096);
  const f = (n) => (n == null || n === "" || !Number.isFinite(Number(n)) ? "—" : looksBytes ? fmtBytes(n) : String(Math.round(Number(n))));
  if (used != null && total != null && Number(total) > 0) {
    const pct = Math.round((Number(used) / Number(total)) * 100);
    return `${f(used)} / ${f(total)} (${pct}%)`;
  }
  return used != null ? f(used) : f(total);
}

function metaChip(label, value, extraClass = "", tip = "") {
  const cls = extraClass ? ` ${extraClass}` : "";
  const tipClass = tip ? " has-tip" : "";
  const tipAttr = tip ? ` tabindex="0" data-tip-text="${escapeHtml(tip)}"` : "";
  return `<span class="meta-chip${tipClass}${cls}"${tipAttr}><span class="meta-label">${escapeHtml(label)}</span> ${escapeHtml(value)}</span>`;
}

function normalizeWifiHistory(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (Array.isArray(res.samples)) return res.samples;
  if (Array.isArray(res.history)) return res.history;
  if (Array.isArray(res.rows)) return res.rows;
  return [];
}

function sampleMetric(s) {
  if (!s) return { y: null, unit: "" };
  if (s.rssi != null && s.rssi !== "" && Number.isFinite(Number(s.rssi))) {
    return { y: Number(s.rssi), unit: "dBm" };
  }
  if (s.signal_pct != null && s.signal_pct !== "" && Number.isFinite(Number(s.signal_pct))) {
    return { y: Number(s.signal_pct), unit: "%" };
  }
  return { y: null, unit: "" };
}

function isRouterWifiSource(src) {
  return WIFI_ROUTER_SRC.has(String(src || "").toLowerCase());
}

function isHostWifiSource(src) {
  return WIFI_HOST_SRC.has(String(src || "").toLowerCase());
}

async function fetchLanWifiHistory(mac) {
  const key = normalizeMac(mac);
  if (!key) return [];
  const toTs = Date.now() / 1000;
  const fromTs = toTs - 86400;
  const tryMac = async (m) => {
    try {
      if (window.idt && typeof window.idt.lanWifiHistory === "function") {
        return normalizeWifiHistory(await window.idt.lanWifiHistory({ mac: m, fromTs, toTs }));
      }
      const q = new URLSearchParams({ mac: m, fromTs: String(fromTs), toTs: String(toTs) });
      return normalizeWifiHistory(await api(`/api/lan/wifi/history?${q}`));
    } catch {
      return [];
    }
  };
  let rows = await tryMac(key);
  const raw = String(mac || "").toUpperCase();
  if (!rows.length && raw && raw !== key) rows = await tryMac(raw);
  return rows;
}

async function fetchRouterHealth(fromPayload) {
  if (fromPayload && typeof fromPayload === "object") return fromPayload;
  try {
    if (window.idt && typeof window.idt.lanRouterHealth === "function") {
      return await window.idt.lanRouterHealth();
    }
    return await api("/api/lan/router/health");
  } catch {
    return null;
  }
}

function paintDevicesGateway(strip, data) {
  if (!strip) return;
  const chips = [];
  if (data && data.gateway) chips.push(metaChip("Gateway", data.gateway));
  const rh = lastRouterHealth && typeof lastRouterHealth === "object" ? lastRouterHealth : null;
  const list = rh && Array.isArray(rh.targets) && rh.targets.length ? rh.targets : rh ? [rh] : [];
  if (!list.length) {
    strip.innerHTML = chips.join("") || `<span class="muted">No gateway detected</span>`;
    return;
  }
  if (list.length > 1) {
    for (const t of list) {
      const name = t.model || t.vendor || t.host || t.id || "Router";
      const errCopy = routerPollErrorCopy(t);
      if (errCopy) {
        chips.push(
          `<span class="meta-chip has-tip" tabindex="0" data-tip-text="${escapeHtml(t.error || errCopy)}"><span class="meta-label">${escapeHtml(name)}</span> <span class="state-error">${escapeHtml(errCopy)}</span></span>`
        );
      } else {
        const cpu =
          t.cpu_pct != null && t.cpu_pct !== "" ? `${Math.round(Number(t.cpu_pct))}%` : "—";
        chips.push(metaChip(name, cpu));
      }
    }
    strip.innerHTML = chips.join("") || `<span class="muted">No gateway detected</span>`;
    bindTooltips(strip);
    return;
  }
  const one = { ...rh, ...list[0] };
  const vendor = one.vendor ? String(one.vendor) : "";
  const model = one.model ? String(one.model) : "";
  const fw = one.firmware ? String(one.firmware) : "";
  if (vendor) chips.push(metaChip("Vendor", vendor));
  if (model) chips.push(metaChip("Model", model, "", fw ? `Firmware ${fw}` : ""));
  const errCopy = routerPollErrorCopy(one);
  if (!errCopy) {
    const wan = one.wan_ok === true ? "up" : one.wan_ok === false ? "down" : "—";
    const wanCls = one.wan_ok === true ? "state-ok" : one.wan_ok === false ? "state-error" : "";
    const wanVal = one.wan_ip ? `${wan} ${one.wan_ip}` : wan;
    chips.push(metaChip("WAN", wanVal, wanCls));
    if (one.cpu_pct != null && one.cpu_pct !== "") {
      chips.push(metaChip("CPU", `${Math.round(Number(one.cpu_pct))}%`));
    } else {
      chips.push(metaChip("CPU", "—"));
    }
    if (one.mem_used != null || one.mem_total != null) {
      chips.push(metaChip("Mem", fmtMemPair(one.mem_used, one.mem_total)));
    } else {
      chips.push(metaChip("Mem", "—"));
    }
  } else {
    chips.push(
      `<span class="meta-chip has-tip" tabindex="0" data-tip-text="${escapeHtml(one.error)}"><span class="meta-label">Poll</span> <span class="state-error">${escapeHtml(errCopy)}</span></span>`
    );
  }
  strip.innerHTML = chips.join("") || `<span class="muted">No gateway detected</span>`;
  bindTooltips(strip);
}

function paintInlineSpark(svg, values) {
  if (!svg) return;
  const w = 120;
  const h = 28;
  const p = 2;
  if (!values.length) {
    svg.replaceChildren();
    return;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const n = values.length;
  const pts = values
    .map((v, i) => {
      const x = p + (i / Math.max(n - 1, 1)) * (w - 2 * p);
      const y = h - p - ((v - min) / span) * (h - 2 * p);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const ns = "http://www.w3.org/2000/svg";
  const poly = document.createElementNS(ns, "polyline");
  poly.setAttribute("fill", "none");
  poly.setAttribute("stroke", "currentColor");
  poly.setAttribute("stroke-width", "1.5");
  poly.setAttribute("stroke-linejoin", "round");
  poly.setAttribute("stroke-linecap", "round");
  poly.setAttribute("points", pts);
  svg.replaceChildren(poly);
  if (n === 1) {
    const [x, y] = pts.split(",");
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", x);
    dot.setAttribute("cy", y);
    dot.setAttribute("r", "2");
    dot.setAttribute("fill", "currentColor");
    svg.appendChild(dot);
  }
}

function hideHostWifiSpark() {
  const wrap = $("#hostWifiSparkWrap");
  if (wrap) wrap.hidden = true;
}

function scheduleHostWifiSpark(s) {
  const wrap = $("#hostWifiSparkWrap");
  const a = s && s.adapter;
  const mac = a && a.type === "wifi" ? a.mac : null;
  if (!mac) {
    hideHostWifiSpark();
    hostWifiSparkMac = "";
    return;
  }
  const now = Date.now();
  if (normalizeMac(mac) === hostWifiSparkMac && now - hostWifiSparkAt < 30000) return;
  hostWifiSparkMac = normalizeMac(mac);
  hostWifiSparkAt = now;
  const seq = ++hostWifiSparkSeq;
  fetchLanWifiHistory(mac)
    .then((rows) => {
      if (seq !== hostWifiSparkSeq) return;
      const host = rows.filter((r) => isHostWifiSource(r.source));
      const vals = host
        .map((r) => {
          if (r.signal_pct != null && Number.isFinite(Number(r.signal_pct))) return Number(r.signal_pct);
          if (r.rssi != null && Number.isFinite(Number(r.rssi))) return Number(r.rssi);
          return null;
        })
        .filter((v) => v != null);
      if (!vals.length) {
        hideHostWifiSpark();
        return;
      }
      if (wrap) wrap.hidden = false;
      paintInlineSpark($("#hostWifiSpark"), vals);
      const cap = $("#hostWifiSparkCap");
      if (cap) cap.textContent = `${vals.length} host samples · 24h`;
    })
    .catch(() => {
      if (seq !== hostWifiSparkSeq) return;
      hideHostWifiSpark();
    });
}

function deviceByMac(mac) {
  const key = macKey(mac);
  if (!key) return null;
  return lastLanDevices.find((d) => macKey(d.mac) === key) || null;
}

function destroyDeviceWifiChart() {
  if (!deviceWifiChart) return;
  unwireChartTip(deviceWifiChart);
  try {
    deviceWifiChart.destroy();
  } catch {
    /* ignore */
  }
  deviceWifiChart = null;
}

function wifiSparkDatasets(samples) {
  const times = [...new Set(samples.map((s) => Number(s.at)).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  const hostBy = new Map();
  const routerBy = new Map();
  const hostUnit = { dBm: 0, "%": 0 };
  const routerUnit = { dBm: 0, "%": 0 };
  for (const s of samples) {
    const at = Number(s.at);
    if (!Number.isFinite(at)) continue;
    const m = sampleMetric(s);
    if (m.y == null) continue;
    if (isHostWifiSource(s.source)) {
      hostBy.set(at, { y: m.y, unit: m.unit, source: s.source });
      if (hostUnit[m.unit] != null) hostUnit[m.unit] += 1;
    } else if (isRouterWifiSource(s.source)) {
      routerBy.set(at, { y: m.y, unit: m.unit, source: s.source });
      if (routerUnit[m.unit] != null) routerUnit[m.unit] += 1;
    }
  }
  const pickUnit = (counts) => (counts.dBm >= counts["%"] ? "dBm" : "%");
  const hostU = pickUnit(hostUnit);
  const routerU = pickUnit(routerUnit);
  const mixed = hostBy.size && routerBy.size && hostU !== routerU;
  const labels = times.map((t) =>
    new Date(t * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
  );
  const hostData = times.map((t) => {
    const p = hostBy.get(t);
    if (!p) return null;
    if (mixed && p.unit !== hostU) return null;
    return p.y;
  });
  const routerData = times.map((t) => {
    const p = routerBy.get(t);
    if (!p) return null;
    if (mixed && p.unit !== routerU) return null;
    return p.y;
  });
  const last = samples.length ? samples[samples.length - 1] : null;
  return { labels, times, hostData, routerData, hostU, routerU, mixed, last, hostBy, routerBy };
}

function ensureDeviceWifiSpark(samples) {
  const ctx = $("#deviceWifiSpark");
  const empty = $("#deviceWifiSparkEmpty");
  const cap = $("#deviceWifiSparkCaption");
  if (!ctx) return;
  const usable = (samples || []).filter((s) => sampleMetric(s).y != null);
  const has = usable.length > 0;
  if (empty) empty.hidden = has;
  if (!has) {
    destroyDeviceWifiChart();
    if (cap) cap.textContent = "Last 24h signal — no samples.";
    return;
  }
  const packed = wifiSparkDatasets(usable);
  const datasets = [];
  if (packed.hostData.some((v) => v != null)) {
    datasets.push({
      label: `Host NIC (${packed.hostU})`,
      data: packed.hostData,
      yAxisID: packed.mixed ? "yHost" : "y",
      borderColor: chartTheme.domain.latency,
      backgroundColor: "rgba(91, 159, 212, 0.12)",
      fill: datasets.length === 0,
      tension: 0.25,
      pointRadius: 0,
      pointHoverRadius: 4,
      pointHitRadius: 16,
      spanGaps: true,
    });
  }
  if (packed.routerData.some((v) => v != null)) {
    datasets.push({
      label: `Router (${packed.routerU})`,
      data: packed.routerData,
      yAxisID: packed.mixed ? "yRouter" : "y",
      borderColor: chartTheme.domain.down,
      backgroundColor: "rgba(62, 207, 142, 0.1)",
      fill: false,
      tension: 0.25,
      pointRadius: 0,
      pointHoverRadius: 4,
      pointHitRadius: 16,
      spanGaps: true,
    });
  }
  if (!datasets.length) {
    destroyDeviceWifiChart();
    if (empty) empty.hidden = false;
    if (cap) cap.textContent = "Last 24h signal — no host/router series.";
    return;
  }
  if (cap) {
    const parts = ["Last 24h"];
    if (packed.hostData.some((v) => v != null)) parts.push("host NIC");
    if (packed.routerData.some((v) => v != null)) parts.push("router");
    cap.textContent = packed.mixed
      ? `${parts.join(" · ")} — mixed units, hover for source`
      : `${parts.join(" vs ")}`;
  }
  const both = datasets.length > 1;
  const scales = packed.mixed
    ? {
        x: chartScaleOpts().x,
        yHost: {
          ...chartScaleOpts().y,
          position: "left",
          beginAtZero: packed.hostU === "%",
          ticks: { callback: (v) => `${v} ${packed.hostU}` },
        },
        yRouter: {
          ...chartScaleOpts().y,
          position: "right",
          beginAtZero: packed.routerU === "%",
          grid: { drawOnChartArea: false },
          ticks: { callback: (v) => `${v} ${packed.routerU}` },
        },
      }
    : {
        ...chartScaleOpts(),
        y: {
          ...chartScaleOpts().y,
          beginAtZero: packed.hostU === "%" || packed.routerU === "%",
          ticks: { callback: (v) => `${v} ${packed.hostU || packed.routerU}` },
        },
      };
  if (deviceWifiChart) {
    deviceWifiChart.data.labels = packed.labels;
    deviceWifiChart.data.datasets = datasets;
    deviceWifiChart.options.plugins.legend.display = both;
    deviceWifiChart.options.scales = scales;
    deviceWifiChart.update("none");
    resizeChartSoon(deviceWifiChart);
    return;
  }
  deviceWifiChart = new Chart(ctx, {
    type: "line",
    data: { labels: packed.labels, datasets },
    options: {
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: both, labels: { boxWidth: 10, color: chartTheme.color() } },
        tooltip: { enabled: false },
      },
      scales,
    },
  });
  wireChartTip(deviceWifiChart, (index, chart) => {
    const title = chart.data.labels?.[index] ?? "";
    const lines = [];
    for (const ds of chart.data.datasets || []) {
      const v = ds.data?.[index];
      if (v == null || Number.isNaN(Number(v))) continue;
      lines.push(`${ds.label}: ${v}`);
    }
    return { title, lines: lines.length ? lines : ["No sample"] };
  });
  resizeChartSoon(deviceWifiChart);
}

function drawerKv(k, v) {
  if (v == null || String(v).trim() === "") return "";
  return `<div class="topo-kv"><span class="topo-k">${escapeHtml(k)}</span><span class="topo-v">${escapeHtml(String(v))}</span></div>`;
}

function closeDeviceWifiDrawer() {
  selectedDeviceMac = "";
  const drawer = $("#deviceWifiDrawer");
  if (drawer) drawer.hidden = true;
  $("#devicesBody")?.querySelectorAll(".device-row.is-selected").forEach((tr) => tr.classList.remove("is-selected"));
  destroyDeviceWifiChart();
}

async function openDeviceWifiDrawer(mac) {
  const key = normalizeMac(mac);
  if (!key) return;
  if (selectedDeviceMac && macKey(selectedDeviceMac) === macKey(mac)) {
    closeDeviceWifiDrawer();
    return;
  }
  selectedDeviceMac = key;
  const d = deviceByMac(mac) || { mac: key };
  const drawer = $("#deviceWifiDrawer");
  const title = $("#deviceWifiDrawerTitle");
  const meta = $("#deviceWifiDrawerMeta");
  const kvs = $("#deviceWifiDrawerKvs");
  if (drawer) drawer.hidden = false;
  if (title) {
    title.textContent = d.alias || d.hostname || d.name || d.ip || key;
  }
  const alertBadge = $("#deviceWifiAlertingBadge");
  if (alertBadge) alertBadge.hidden = !d.wifi_alerting;
  $("#devicesBody")?.querySelectorAll(".device-row").forEach((tr) => {
    tr.classList.toggle("is-selected", macKey(tr.getAttribute("data-mac")) === macKey(mac));
  });
  const tx = d.wifi_tx_mbps != null ? `${fmtMbps(d.wifi_tx_mbps)} Mbps` : "";
  const rx = d.wifi_rx_mbps != null ? `${fmtMbps(d.wifi_rx_mbps)} Mbps` : "";
  const rates = [tx && `TX ${tx}`, rx && `RX ${rx}`].filter(Boolean).join(" · ");
  if (kvs) {
    kvs.innerHTML = [
      drawerKv("MAC", d.mac || key),
      drawerKv("IP", d.ip),
      drawerKv("Band", wifiBandLabel(d.wifi_band) || d.wifi_band),
      drawerKv("RSSI", d.wifi_rssi != null ? `${Math.round(Number(d.wifi_rssi))} dBm` : ""),
      drawerKv("Signal", d.wifi_signal_pct != null ? `${Math.round(Number(d.wifi_signal_pct))}%` : ""),
      drawerKv("Rates", rates),
      drawerKv("Node / AP MAC", d.wifi_node_mac),
      drawerKv("SSID", d.wifi_ssid),
      drawerKv("Last RF", d.last_wifi_at ? fmtTs(d.last_wifi_at) : ""),
      drawerKv("Source", "…"),
    ].join("");
  }
  if (meta) meta.textContent = d.ip ? `${d.ip}${d.mac ? ` · ${d.mac}` : ""}` : key;
  const ping = $("#deviceWifiDrawerPing");
  const trace = $("#deviceWifiDrawerTrace");
  if (ping) ping.disabled = !d.ip;
  if (trace) trace.disabled = !d.ip;
  const samples = await fetchLanWifiHistory(d.mac || key);
  if (macKey(selectedDeviceMac) !== macKey(mac)) return;
  const last = samples.length ? samples[samples.length - 1] : null;
  const src = last && last.source ? last.source : "";
  if (kvs) {
    const lastTx = last && last.tx_mbps != null ? `${fmtMbps(last.tx_mbps)} Mbps` : tx;
    const lastRx = last && last.rx_mbps != null ? `${fmtMbps(last.rx_mbps)} Mbps` : rx;
    const lastRates = [lastTx && `TX ${lastTx}`, lastRx && `RX ${lastRx}`].filter(Boolean).join(" · ");
    kvs.innerHTML = [
      drawerKv("MAC", d.mac || key),
      drawerKv("IP", d.ip),
      drawerKv("Band", wifiBandLabel(last?.band || d.wifi_band) || d.wifi_band),
      drawerKv("RSSI", (last?.rssi ?? d.wifi_rssi) != null ? `${Math.round(Number(last?.rssi ?? d.wifi_rssi))} dBm` : ""),
      drawerKv("Signal", (last?.signal_pct ?? d.wifi_signal_pct) != null ? `${Math.round(Number(last?.signal_pct ?? d.wifi_signal_pct))}%` : ""),
      drawerKv("Rates", lastRates),
      drawerKv("Node / AP MAC", last?.node_mac || d.wifi_node_mac),
      drawerKv("SSID", last?.ssid || d.wifi_ssid),
      drawerKv("Last RF", last?.at ? fmtTs(last.at) : d.last_wifi_at ? fmtTs(d.last_wifi_at) : ""),
      drawerKv("Sample source", src || "no samples"),
    ].join("");
  }
  ensureDeviceWifiSpark(samples);
}

function confirmRouterAction(message) {
  return new Promise((resolve) => {
    const dlg = $("#routerActionConfirm");
    const text = $("#routerActionConfirmText");
    const ok = $("#routerActionConfirmOk");
    const cancel = $("#routerActionConfirmCancel");
    if (!dlg || typeof dlg.showModal !== "function" || !text || !ok || !cancel) {
      resolve(window.confirm(message));
      return;
    }
    text.textContent = message;
    const done = (v) => {
      ok.removeEventListener("click", onOk);
      cancel.removeEventListener("click", onCancel);
      dlg.removeEventListener("cancel", onDlgCancel);
      if (dlg.open) dlg.close();
      resolve(v);
    };
    const onOk = () => done(true);
    const onCancel = () => done(false);
    const onDlgCancel = (ev) => {
      ev.preventDefault();
      done(false);
    };
    ok.addEventListener("click", onOk);
    cancel.addEventListener("click", onCancel);
    dlg.addEventListener("cancel", onDlgCancel);
    dlg.showModal();
  });
}

function paintDevicesDisabled(data, meta, tbody) {
  const banner = $("#devicesDisabledBanner");
  const warning = data?.warning || data?.error || data?.meta?.warning || "";
  const off = data && (data.ok === false || data.lan_devices_enabled === false);
  if (banner) {
    banner.hidden = !(off && warning);
    if (warning) banner.textContent = warning;
  }
  if (meta && warning) meta.textContent = warning;
  if (off && tbody && !(data.devices || []).length) {
    tbody.innerHTML =
      `<tr><td colspan="${DEVICES_COLS}" class="muted state-error">${escapeHtml(warning || "Devices unavailable")}</td></tr>`;
    return true;
  }
  return false;
}

function hostnameSourceTip(d) {
  const src = d.hostname_source || d.name_source || "none";
  const host = d.hostname || d.name || "";
  if (!host) return "Hostname empty (none). PTR/NBT run after ARP, rate-limited — not a passive cache.";
  return `Hostname: ${host} · source ${src} (PTR / NBT / none).`;
}

function devicesRowHtml(d) {
  const mac = escapeHtml(d.mac || "");
  const ip = escapeHtml(d.ip || "");
  const host = escapeHtml(d.hostname || d.name || "");
  const cat = escapeHtml(d.category || "unknown");
  const seen = [d.first_seen && `first ${fmtTs(d.first_seen)}`, d.last_seen && `last ${fmtTs(d.last_seen)}`]
    .filter(Boolean)
    .join(" · ");
  const ports = (d.last_scan_ports || d.open_ports || [])
    .map((p) => {
      const n = typeof p === "object" ? p.port : p;
      const tip = `Last scan open port ${n}${p.banner ? ` · ${p.banner}` : ""}`;
      return `<span class="pill device-port-chip has-tip" tabindex="0" data-tip-text="${escapeHtml(tip)}">${escapeHtml(String(n))}</span>`;
    })
    .join("");
  const pills = [];
  pills.push(d.online ? `<span class="pill pill-ok">online</span>` : `<span class="pill pill-unknown">offline</span>`);
  if (d.gateway) pills.push(`<span class="pill">gw</span>`);
  if (d.source === "active_scan") pills.push(`<span class="pill">active scan</span>`);
  return `<tr class="device-row" tabindex="0" data-mac="${mac}" data-ip="${ip}">
    <td${tipCellAttr([d.online ? "Online" : "Offline", seen].filter(Boolean).join(" · "))}>${pills.join(" ")}</td>
    <td${tipCellAttr(d.ip ? `IP ${d.ip}` : "No IP")}>${ip}</td>
    <td${tipCellAttr(hostnameSourceTip(d))}>${host || "—"}</td>
    <td${tipCellAttr(d.mac ? `MAC ${d.mac}` : "No MAC")}>${mac}</td>
    <td${tipCellAttr(d.vendor ? `Vendor ${d.vendor}` : "Unknown vendor")}>${escapeHtml(d.vendor || "")}</td>
    <td${tipCellAttr(`Category ${cat} (OUI heuristic)`)}>${cat}${ports ? ` ${ports}` : ""}</td>
    <td${tipCellAttr(wifiCellTip(d))}>${escapeHtml(wifiCellText(d))}</td>
    <td><input type="text" class="device-alias" data-mac="${mac}" value="${escapeHtml(d.alias || "")}" maxlength="120" aria-label="Alias" /></td>
    <td>
      <button type="button" class="btn btn-secondary device-wol" data-mac="${mac}">WOL</button>
      <button type="button" class="btn btn-secondary device-router" data-mac="${mac}">Notify router</button>
      ${lastRouterWrites.setClientBlocked && mac
        ? `<button type="button" class="btn btn-secondary device-block" data-mac="${mac}">Block</button><button type="button" class="btn btn-secondary device-allow" data-mac="${mac}">Allow</button>`
        : ""}
      <button type="button" class="btn btn-secondary device-scan" data-ip="${ip}">Scan</button>
      <button type="button" class="btn btn-secondary device-filter" data-ip="${ip}">Connections</button>
      <button type="button" class="btn btn-secondary device-ping" data-ip="${ip}">Ping</button>
      <button type="button" class="btn btn-secondary device-traceroute" data-ip="${ip}">Traceroute</button>
    </td>
  </tr>`;
}

async function refreshDevicesPanel() {
  const meta = $("#devicesMeta");
  const tbody = $("#devicesBody");
  const strip = $("#devicesGatewayStrip");
  try {
    const data = await api("/api/lan/devices/refresh");
    if (paintDevicesDisabled(data, meta, tbody)) {
      bindTooltips(tbody);
      return;
    }
    const devices = data.devices || [];
    lastLanDevices = devices;
    lastRouterHealth = data.router_health || null;
    lastRouterWrites = data.router_writes || { enabled: false, setClientBlocked: false, setGuestWifi: false };
    if (lastRouterHealth == null) {
      lastRouterHealth = await fetchRouterHealth(null);
    }
    paintDevicesGateway(strip, data);
    if (meta) {
      meta.textContent = data.warning || `${devices.length} devices · ${data.disclaimer || "passive neighbor cache"}`;
    }
    if (tbody) {
      tbody.innerHTML = devices.map(devicesRowHtml).join("") ||
        `<tr><td colspan="${DEVICES_COLS}" class="muted">No devices yet — click Refresh</td></tr>`;
      if (selectedDeviceMac) {
        const row = [...tbody.querySelectorAll(".device-row")].find(
          (tr) => macKey(tr.getAttribute("data-mac")) === macKey(selectedDeviceMac)
        );
        if (row) {
          row.classList.add("is-selected");
        } else {
          closeDeviceWifiDrawer();
        }
      }
      bindTooltips(tbody);
    }
  } catch (e) {
    if (meta) meta.textContent = e.message || "Devices failed";
  }
}

function topologyNodeKey(node, index) {
  return String(node.ip || node.label || index);
}

function topologyShortLabel(node) {
  return String(node.gateway ? "Gateway" : node.label || node.ip || "Node").slice(0, 18);
}

function topologyAvoidLabel(sel, positions) {
  const candidates = [
    { x: sel.x, y: sel.y + sel.r + 16, anchor: "middle" },
    { x: sel.x, y: sel.y - sel.r - 8, anchor: "middle" },
    { x: sel.x + sel.r + 10, y: sel.y + 4, anchor: "start" },
    { x: sel.x - sel.r - 10, y: sel.y + 4, anchor: "end" },
  ];
  for (const c of candidates) {
    const hit = positions.some(
      (p) => p.index !== sel.index && Math.hypot(p.x - c.x, p.y - c.y) < (p.r || 10) + 10
    );
    if (!hit) return c;
  }
  return candidates[0];
}

function topologyLayout(nodes, edges) {
  if (!nodes.length) return { width: 720, height: 300, positions: [], rootIndex: -1 };
  const degree = new Map();
  for (const edge of edges || []) {
    for (const id of [edge.from, edge.to]) degree.set(String(id), (degree.get(String(id)) || 0) + 1);
  }
  let rootIndex = nodes.findIndex((node) => node.gateway);
  if (rootIndex < 0) {
    rootIndex = nodes.reduce((best, node, index) => {
      const score = degree.get(topologyNodeKey(node, index)) || 0;
      const bestScore = degree.get(topologyNodeKey(nodes[best], best)) || 0;
      return score > bestScore ? index : best;
    }, 0);
  }

  const placed = [];
  let offset = 0;
  let ring = 0;
  const remaining = nodes.map((node, index) => ({ node, index })).filter(({ index }) => index !== rootIndex);
  while (offset < remaining.length) {
    const capacity = 14 + ring * 8;
    const count = Math.min(capacity, remaining.length - offset);
    const radius = 92 + ring * 72;
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 + (i / count) * Math.PI * 2;
      placed.push({ ...remaining[offset + i], angle, radius });
    }
    offset += count;
    ring += 1;
  }
  const maxRadius = placed.reduce((max, item) => Math.max(max, item.radius), 0);
  const width = Math.max(720, maxRadius * 2 + 100);
  const height = Math.max(300, maxRadius * 2 + 60);
  const cx = width / 2;
  const cy = height / 2;
  const positions = nodes.map((node, index) => ({ node, index, x: cx, y: cy }));
  for (const item of placed) {
    positions[item.index] = {
      node: item.node,
      index: item.index,
      x: cx + Math.cos(item.angle) * item.radius,
      y: cy + Math.sin(item.angle) * item.radius,
    };
  }
  return { width, height, positions, rootIndex };
}

function topologyNodeTip(node) {
  if (typeof window !== "undefined" && window.__idtTopologyDetailLines) {
    return window.__idtTopologyDetailLines(node).join(" · ");
  }
  const lines = [];
  const push = (label, value) => {
    const text = value == null || value === "" ? "" : String(value).trim();
    if (!text) return;
    lines.push(`${label}: ${text}`);
  };
  const status =
    node.ok === true ? "online" : node.ok === false ? node.error || "offline" : null;
  push("IP", node.ip);
  if (node.label && node.label !== node.ip) push("Name", node.label);
  push("Alias", node.alias);
  push("Hostname", node.hostname);
  push("sysName", node.sysName);
  push("Vendor", node.vendor);
  push("MAC", node.mac);
  push("Status", status);
  if (node.gateway) push("Role", "Gateway");
  push("Neighbor", node.state);
  push("IP scope", node.ip_scope);
  push("Adapter", node.iface);
  push("Source", node.source);
  if (node.first_seen) {
    try {
      push("First seen", new Date(Number(node.first_seen) * 1000).toISOString().replace("T", " ").slice(0, 19) + "Z");
    } catch {
      /* ignore */
    }
  }
  if (node.last_seen) {
    try {
      push("Last seen", new Date(Number(node.last_seen) * 1000).toISOString().replace("T", " ").slice(0, 19) + "Z");
    } catch {
      /* ignore */
    }
  }
  if (node.conn_count != null) push("Connections", String(node.conn_count));
  push("sysDescr", node.sysDescr);
  push("sysObjectID", node.sysObjectID);
  if (node.ifCount != null) push("Interfaces", String(node.ifCount));
  return lines.join(" · ") || String(node.ip || "device");
}

function topologyDetailHtml(node) {
  const rows = [
    ["MAC", node.mac],
    ["Vendor", node.vendor],
    ["Alias", node.alias],
    ["Hostname", node.hostname],
    ["sysName", node.sysName],
    ["Adapter", node.iface],
    ["IP scope", node.ip_scope],
    ["Neighbor state", node.state],
    ["Source", node.source],
    ["Gateway", node.gateway ? "yes" : ""],
    [
      "First seen",
      node.first_seen
        ? (() => {
            try {
              return new Date(Number(node.first_seen) * 1000).toLocaleString();
            } catch {
              return "";
            }
          })()
        : "",
    ],
    [
      "Last seen",
      node.last_seen
        ? (() => {
            try {
              return new Date(Number(node.last_seen) * 1000).toLocaleString();
            } catch {
              return "";
            }
          })()
        : "",
    ],
    ["Connections", node.conn_count != null ? String(node.conn_count) : ""],
    ["sysObjectID", node.sysObjectID],
    ["Interface count", node.ifCount != null ? String(node.ifCount) : ""],
    ["sysDescr", node.sysDescr],
  ]
    .filter(([, v]) => v != null && String(v).trim() !== "")
    .map(
      ([k, v]) =>
        `<div class="topo-kv"><span class="topo-k">${escapeHtml(k)}</span><span class="topo-v">${escapeHtml(String(v))}</span></div>`
    )
    .join("");
  return rows || `<span class="muted">No extra fields</span>`;
}

function bindTopoExpands(root) {
  if (!root) return;
  root.querySelectorAll(".topo-expand").forEach((btn) => {
    if (btn.dataset.boundExpand) return;
    btn.dataset.boundExpand = "1";
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("aria-controls");
      const panel = id ? document.getElementById(id) : null;
      if (!panel) return;
      const open = panel.hasAttribute("hidden");
      if (open) panel.removeAttribute("hidden");
      else panel.setAttribute("hidden", "");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.textContent = open ? "▾" : "▸";
    });
  });
}

function topologyGraphHtml(nodes, edges) {
  if (!nodes.length) {
    topoPositions = [];
    return `<div class="topo-empty muted">No topology nodes yet</div>`;
  }
  const layout = topologyLayout(nodes, edges);
  const byId = new Map();
  for (const point of layout.positions) {
    byId.set(topologyNodeKey(point.node, point.index), point);
  }
  topoPositions = layout.positions.map((p) => ({
    ...p,
    key: topologyNodeKey(p.node, p.index),
    r: p.index === layout.rootIndex ? 16 : 10,
  }));
  const lines = (edges || [])
    .map((edge) => {
      const from = byId.get(String(edge.from));
      const to = byId.get(String(edge.to));
      return from && to
        ? `<line class="topo-edge" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}"></line>`
        : "";
    })
    .join("");
  const nodeGroups = layout.positions
    .map(({ node, index, x, y }) => {
      const isRoot = index === layout.rootIndex;
      const key = topologyNodeKey(node, index);
      const isSnmp = node.source === "snmp" || node.source === "lldp-stub";
      const tip = topologyNodeTip(node);
      const r = isRoot ? 16 : 10;
      const snmpFill = isSnmp && node.ok ? ' style="fill:var(--amber)"' : "";
      return `<g class="topo-node-group has-tip" tabindex="0" role="img"
        data-topo-key="${escapeHtml(key)}"
        aria-label="${escapeHtml(tip)}" data-tip-text="${escapeHtml(tip)}">
        <circle cx="${x}" cy="${y}" r="${r}"${snmpFill}
          class="topo-node ${node.ok ? "ok" : "bad"}${isRoot ? " root" : ""}${isSnmp ? " snmp" : ""}"></circle>
      </g>`;
    })
    .join("");
  const online = nodes.filter((node) => node.ok).length;
  return `<div class="topo-graph-head">
      <span>${nodes.length} devices · ${online} online</span>
      <span class="muted">Hover or focus a node for details</span>
    </div>
    <div class="topo-viewport">
    <svg viewBox="0 0 ${layout.width} ${layout.height}" role="img"
      aria-label="Radial topology map with ${nodes.length} nodes">${lines}${nodeGroups}</svg>
    </div>`;
}

function paintTopoSelectedLabel() {
  const svg = $("#topoGraph")?.querySelector("svg");
  if (!svg) return;
  svg.querySelectorAll("text.topo-label").forEach((t) => t.remove());
  if (!topoSelectedKey) return;
  const sel = topoPositions.find((p) => p.key === topoSelectedKey);
  if (!sel) return;
  const pos = topologyAvoidLabel(sel, topoPositions);
  const el = document.createElementNS("http://www.w3.org/2000/svg", "text");
  el.setAttribute("x", String(pos.x));
  el.setAttribute("y", String(pos.y));
  el.setAttribute("text-anchor", pos.anchor);
  el.setAttribute("class", "topo-label");
  el.textContent = topologyShortLabel(sel.node);
  svg.appendChild(el);
}

function selectTopoNode(key, { scrollRow = true } = {}) {
  topoSelectedKey = key || null;
  const graph = $("#topoGraph");
  const tbody = $("#topoBody");
  graph?.querySelectorAll(".topo-node-group").forEach((g) => {
    const on = !!topoSelectedKey && g.dataset.topoKey === topoSelectedKey;
    g.classList.toggle("is-selected", on);
    g.querySelector(".topo-node")?.classList.toggle("selected", on);
  });
  tbody?.querySelectorAll(".topo-row").forEach((tr) => {
    tr.classList.toggle("is-selected", !!topoSelectedKey && tr.dataset.topoKey === topoSelectedKey);
  });
  paintTopoSelectedLabel();
  if (scrollRow && topoSelectedKey) {
    tbody?.querySelector(".topo-row.is-selected")?.scrollIntoView({ block: "nearest" });
  }
}

function applyTopoTransform(instant) {
  const vp = $("#topoGraph")?.querySelector(".topo-viewport");
  if (!vp) return;
  vp.style.transition = instant || prefersReducedMotion() ? "none" : "";
  vp.style.transform = `translate(${topoCam.x}px, ${topoCam.y}px) scale(${topoCam.k})`;
}

function topoZoomAt(clientX, clientY, factor) {
  const graph = $("#topoGraph");
  if (!graph?.querySelector(".topo-viewport")) return;
  const r = graph.getBoundingClientRect();
  const mx = clientX - r.left;
  const my = clientY - r.top;
  const next = Math.min(4, Math.max(0.4, topoCam.k * factor));
  const ratio = next / topoCam.k;
  topoCam.x = mx - (mx - topoCam.x) * ratio;
  topoCam.y = my - (my - topoCam.y) * ratio;
  topoCam.k = next;
  applyTopoTransform(prefersReducedMotion());
}

function bindTopoSelect() {
  const graph = $("#topoGraph");
  if (graph && !graph.dataset.boundSelect) {
    graph.dataset.boundSelect = "1";
    graph.addEventListener("click", (e) => {
      const g = e.target.closest(".topo-node-group");
      if (!g || !graph.contains(g)) return;
      selectTopoNode(g.dataset.topoKey);
    });
    graph.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const g = e.target.closest(".topo-node-group");
      if (!g) return;
      e.preventDefault();
      selectTopoNode(g.dataset.topoKey);
    });
  }
  const tbody = $("#topoBody");
  if (tbody && !tbody.dataset.boundSelect) {
    tbody.dataset.boundSelect = "1";
    tbody.addEventListener("click", (e) => {
      const tr = e.target.closest(".topo-row");
      if (!tr || !tbody.contains(tr)) return;
      selectTopoNode(tr.dataset.topoKey, { scrollRow: false });
    });
    tbody.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target.closest(".topo-expand")) return;
      const tr = e.target.closest(".topo-row");
      if (!tr) return;
      e.preventDefault();
      selectTopoNode(tr.dataset.topoKey, { scrollRow: false });
    });
  }
}

function bindTopoPanZoom() {
  const graph = $("#topoGraph");
  if (graph && !graph.dataset.boundPanZoom) {
    graph.dataset.boundPanZoom = "1";
    graph.classList.add("is-zoomable");
    let pan = null;
    graph.addEventListener(
      "wheel",
      (e) => {
        if (prefersReducedMotion()) return;
        if (!e.target.closest(".topo-viewport")) return;
        e.preventDefault();
        topoZoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.25 : 0.8);
      },
      { passive: false }
    );
    graph.addEventListener("pointerdown", (e) => {
      if (prefersReducedMotion()) return;
      if (e.button !== 0) return;
      if (e.target.closest(".topo-node-group")) return;
      if (!e.target.closest(".topo-viewport")) return;
      pan = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: topoCam.x, oy: topoCam.y };
      graph.setPointerCapture(e.pointerId);
    });
    graph.addEventListener("pointermove", (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      topoCam.x = pan.ox + (e.clientX - pan.sx);
      topoCam.y = pan.oy + (e.clientY - pan.sy);
      graph.classList.add("is-panning");
      applyTopoTransform(true);
    });
    const endPan = (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      pan = null;
      graph.classList.remove("is-panning");
    };
    graph.addEventListener("pointerup", endPan);
    graph.addEventListener("pointercancel", endPan);
  }
  const zoom = $("#topoZoom");
  if (zoom && !zoom.dataset.boundZoom) {
    zoom.dataset.boundZoom = "1";
    const centerZoom = (factor) => {
      const g = $("#topoGraph");
      if (!g) return;
      const box = g.getBoundingClientRect();
      topoZoomAt(box.left + box.width / 2, box.top + box.height / 2, factor);
    };
    $("#topoZoomIn")?.addEventListener("click", () => centerZoom(1.25));
    $("#topoZoomOut")?.addEventListener("click", () => centerZoom(0.8));
    $("#topoZoomReset")?.addEventListener("click", () => {
      topoCam = { k: 1, x: 0, y: 0 };
      applyTopoTransform(prefersReducedMotion());
    });
  }
}

async function refreshTopologyPanel() {
  const meta = $("#topoMeta");
  const tbody = $("#topoBody");
  const graph = $("#topoGraph");
  if (meta) meta.textContent = "Loading topology…";
  try {
    const data = await api("/api/lan/topology");
    if (meta) {
      const mode = data.mode === "neighbor" ? "neighbor map" : "SNMP";
      meta.textContent = data.ok
        ? `${(data.nodes || []).length} nodes · ${mode}${data.warning ? " — " + data.warning : ""}`
        : data.error || "Topology failed";
    }
    if (tbody) {
      tbody.innerHTML =
        (data.nodes || [])
          .map((n, idx) => {
            const tip = topologyNodeTip(n);
            const detailId = `topo-detail-${idx}`;
            const status = n.ok ? "ok" : n.error || "fail";
            return `<tr class="topo-row has-tip" tabindex="0" data-topo-key="${escapeHtml(topologyNodeKey(n, idx))}" data-tip-text="${escapeHtml(tip)}">
            <td><button type="button" class="row-expand topo-expand" aria-expanded="false" aria-controls="${detailId}" aria-label="Show node details">▸</button></td>
            <td>${escapeHtml(n.ip || "")}</td>
            <td>${escapeHtml(n.label || "")}</td>
            <td>${escapeHtml(status)}</td>
            <td>${escapeHtml(n.state || "")}</td>
            <td>${escapeHtml(n.source || "")}</td>
            <td>${n.conn_count != null ? escapeHtml(String(n.conn_count)) : "—"}</td>
            <td>${escapeHtml(n.sysDescr || "Device")}</td>
          </tr>
          <tr id="${detailId}" class="topo-detail-row" hidden>
            <td colspan="8"><div class="topo-detail">${topologyDetailHtml(n)}</div></td>
          </tr>`;
          })
          .join("") || `<tr><td colspan="8" class="muted">No topology nodes</td></tr>`;
      bindTooltips(tbody);
      bindTopoExpands(tbody);
    }
    if (graph) {
      const nodes = data.nodes || [];
      graph.innerHTML = topologyGraphHtml(nodes, data.edges || []);
      bindTooltips(graph);
      bindTopoPanZoom();
      bindTopoSelect();
      applyTopoTransform(true);
      const keys = new Set(nodes.map((n, i) => topologyNodeKey(n, i)));
      if (topoSelectedKey && keys.has(topoSelectedKey)) {
        selectTopoNode(topoSelectedKey, { scrollRow: false });
      } else {
        topoSelectedKey = null;
        paintTopoSelectedLabel();
      }
    }
  } catch (e) {
    if (meta) meta.textContent = e.message || "Topology failed";
  }
}

async function refreshSnifferPanel() {
  const q = [];
  const proto = $("#sniffProto")?.value?.trim();
  const host = $("#sniffHost")?.value?.trim();
  const port = $("#sniffPort")?.value;
  if (proto) q.push(`proto=${encodeURIComponent(proto)}`);
  if (host) q.push(`host=${encodeURIComponent(host)}`);
  if (port) q.push(`port=${encodeURIComponent(port)}`);
  const data = await api(`/api/lan/sniffer/events?${q.join("&")}`);
  const meta = $("#sniffMeta");
  if (meta) meta.textContent = data.running ? `Capturing · ${data.count || 0} buffered` : "Stopped";
  const tbody = $("#sniffBody");
  if (tbody) {
    tbody.innerHTML =
      (data.events || [])
        .map((ev) => {
          const t = ev.ts ? new Date(ev.ts * 1000).toLocaleTimeString() : "";
          return `<tr>
            <td>${escapeHtml(t)}</td>
            <td>${escapeHtml(ev.event || "")}</td>
            <td>${escapeHtml(ev.proto || "")}</td>
            <td>${escapeHtml(`${ev.src}:${ev.sport}`)}</td>
            <td>${escapeHtml(`${ev.dst}:${ev.dport}`)}</td>
            <td>${escapeHtml(ev.process || "")}</td>
          </tr>`;
        })
        .join("") || `<tr><td colspan="6" class="muted">No events</td></tr>`;
    bindSnifferRowTips(tbody);
  }
}

function bindSnifferRowTips(tbody) {
  if (!tbody) return;
  tbody.querySelectorAll("tr").forEach((tr) => {
    const tds = tr.querySelectorAll("td");
    if (tds.length < 6) return;
    const ev = (tds[1].textContent || "").trim();
    tds[1].classList.add("has-tip");
    tds[1].tabIndex = 0;
    tds[1].setAttribute("data-tip-text", ev ? `Flow ${ev} — snapshot metadata, not a packet capture.` : "Event type.");
  });
  bindTooltips(tbody);
}

function startSniffPoll() {
  stopSniffPoll();
  sniffPollTimer = setInterval(() => {
    refreshSnifferPanel().catch(() => {});
  }, 2000);
}

async function runScan() {
  const host = ($("#scanTarget")?.value || "").trim();
  if (!host) {
    alert("Enter a private target IP");
    return;
  }
  if (!confirm(`Scan ${host}? Only private/local IPs are allowed.`)) return;
  const meta = $("#scanMeta");
  if (meta) meta.textContent = "Scanning…";
  try {
    const data = await api("/api/lan/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host }),
    });
    const tbody = $("#scanBody");
    const open = (data.ports || []).filter((p) => p.open);
    const cves = data.cves || [];
    if (tbody) {
      tbody.innerHTML =
        open
          .map((p) => {
            const hits = cves
              .filter((c) => c.port === p.port)
              .map((c) => `<span class="pill">${escapeHtml(c.severity)} ${escapeHtml(c.cve)}</span>`)
              .join(" ");
            return `<tr>
              <td>${p.port}</td>
              <td>${escapeHtml(p.banner || "")}</td>
              <td>${hits || "—"}</td>
            </tr>`;
          })
          .join("") || `<tr><td colspan="3" class="muted">No open ports in top set</td></tr>`;
      bindScanRowTips(tbody);
    }
    if (meta) {
      meta.textContent = data.ok
        ? `${open.length} open · ${(data.cves || []).length} advisories (stale/offline)`
        : data.error || "Scan failed";
    }
  } catch (e) {
    if (meta) meta.textContent = e.message || "Scan failed";
  }
}

async function runNearbyWifi() {
  const meta = $("#nearbyWifiMeta");
  const tbody = $("#nearbyWifiBody");
  const btn = $("#nearbyWifiRun");
  if (btn) btn.disabled = true;
  if (meta) meta.textContent = "Scanning nearby BSS…";
  try {
    const data = await api("/api/lan/wifi/nearby");
    const rows = (data && data.networks) || [];
    if (tbody) {
      tbody.innerHTML =
        rows
          .map((r) => {
            const sig =
              r.rssi != null
                ? `${Math.round(Number(r.rssi))} dBm`
                : r.signal != null
                  ? `${Math.round(Number(r.signal))}%`
                  : "—";
            const ch = [r.band ? `${r.band} GHz` : "", r.channel != null ? `ch ${r.channel}` : ""]
              .filter(Boolean)
              .join(" · ");
            return `<tr>
              <td>${escapeHtml(r.ssid || "(hidden)")}</td>
              <td>${escapeHtml(r.bssid || "—")}</td>
              <td>${escapeHtml(ch || "—")}</td>
              <td>${escapeHtml(sig)}</td>
              <td>${escapeHtml(r.security || "—")}</td>
            </tr>`;
          })
          .join("") || `<tr><td colspan="5" class="muted">No BSS in this snapshot</td></tr>`;
      bindTooltips(tbody);
    }
    if (meta) {
      const warn = data && data.warning ? ` · ${data.warning}` : "";
      meta.textContent =
        data && data.ok
          ? `${rows.length} BSS · ${data.disclaimer || "Snapshot when you clicked — not a site survey."}${warn}`
          : (data && data.warning) || "Nearby scan failed";
    }
  } catch (err) {
    if (meta) meta.textContent = (err && err.message) || "Nearby scan failed";
  } finally {
    if (btn) btn.disabled = false;
  }
}

function bindScanRowTips(tbody) {
  if (!tbody) return;
  tbody.querySelectorAll("tr").forEach((tr) => {
    const tds = tr.querySelectorAll("td");
    if (tds.length < 3) return;
    const port = (tds[0].textContent || "").trim();
    const cve = (tds[2].textContent || "").trim();
    tds[0].classList.add("has-tip");
    tds[0].tabIndex = 0;
    tds[0].setAttribute("data-tip-text", port ? `Open port ${port} on a private/known-device target.` : "Port.");
    tds[2].classList.add("has-tip");
    tds[2].tabIndex = 0;
    tds[2].setAttribute(
      "data-tip-text",
      !cve || cve === "—" ? "No advisory for this port." : `CVE advisory (stale/offline): ${cve}`
    );
  });
  bindTooltips(tbody);
}

function setupConnectionsPanel() {
  document.querySelectorAll(".conn-seg .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.getAttribute("data-conn-view") || "devices";
      setConnView(v);
    });
  });
  const refresh = $("#connRefresh");
  if (refresh) refresh.addEventListener("click", () => refreshConnectionsPanel());
  const established = $("#connEstablishedOnly");
  if (established) {
    established.addEventListener("change", () => refreshConnectionsPanel());
  }
  const resolveDns = $("#connResolveDns");
  if (resolveDns) {
    resolveDns.addEventListener("change", async () => {
      const on = !!resolveDns.checked;
      const formBox = $("#settingsResolveDns");
      if (formBox) formBox.checked = on;
      try {
        await api("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connections_resolve_dns: on }),
        });
      } catch (e) {
        console.error(e);
      }
      refreshConnectionsPanel();
    });
  }
  const auto = $("#connAutoRefresh");
  if (auto) auto.addEventListener("change", () => syncConnAutoRefresh());
  const usageRefresh = $("#usageRefresh");
  if (usageRefresh) usageRefresh.addEventListener("click", () => refreshUsagePanel());
  const usageEnable = $("#usageEnableBtn");
  if (usageEnable) usageEnable.addEventListener("click", () => enableUsageMonitoring());
  const usageClear = $("#usageClear");
  if (usageClear) {
    usageClear.addEventListener("click", async () => {
      if (!confirm("Clear all stored usage history?")) return;
      try {
        await api("/api/usage/clear");
        await refreshUsagePanel();
      } catch (e) {
        alert(e.message || "Clear failed");
      }
    });
  }
  const usageExport = $("#usageExport");
  if (usageExport) {
    usageExport.addEventListener("click", async () => {
      usageExport.disabled = true;
      try {
        const res = await api("/api/usage/export");
        if (res.path) alert(`Exported to ${res.path}`);
      } catch (e) {
        alert(e.message || "Export failed");
      } finally {
        usageExport.disabled = false;
      }
    });
  }
  const usageSearch = $("#usageSearch");
  if (usageSearch) {
    usageSearch.addEventListener("input", () => renderUsageLiveRows(lastUsageLiveApps));
  }
  const usageSort = $("#usageSort");
  if (usageSort) {
    usageSort.addEventListener("change", () => renderUsageLiveRows(lastUsageLiveApps));
  }
  wireUsageLiveActions();

  const devicesRefresh = $("#devicesRefresh");
  if (devicesRefresh) devicesRefresh.addEventListener("click", () => refreshDevicesPanel());
  const exportCsv = $("#devicesExportCsv");
  if (exportCsv) {
    exportCsv.addEventListener("click", async () => {
      const res = await api("/api/lan/devices/export?format=csv");
      if (res.path) alert(`Exported to ${res.path}`);
    });
  }
  const exportJson = $("#devicesExportJson");
  if (exportJson) {
    exportJson.addEventListener("click", async () => {
      const res = await api("/api/lan/devices/export?format=json");
      if (res.path) alert(`Exported to ${res.path}`);
    });
  }
  const devicesBody = $("#devicesBody");
  if (devicesBody) {
    devicesBody.addEventListener("change", async (e) => {
      const input = e.target.closest(".device-alias");
      if (!input) return;
      await api("/api/lan/devices/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mac: input.getAttribute("data-mac"), alias: input.value }),
      });
    });
    devicesBody.addEventListener("click", async (e) => {
      if (!e.target.closest("button, input, a")) {
        const tr = e.target.closest("tr.device-row");
        if (tr) openDeviceWifiDrawer(tr.getAttribute("data-mac"));
        return;
      }
      const wol = e.target.closest(".device-wol");
      if (wol) {
        const res = await api("/api/lan/wol", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mac: wol.getAttribute("data-mac") }),
        });
        alert(res.ok ? res.tip || "WOL sent" : res.error || "WOL failed");
        return;
      }
      const router = e.target.closest(".device-router");
      if (router) {
        const res = await api("/api/lan/router-notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mac: router.getAttribute("data-mac") }),
        });
        alert(res.ok ? "Router webhook sent" : res.error || "Failed");
        return;
      }
      const blockBtn = e.target.closest(".device-block, .device-allow");
      if (blockBtn) {
        const mac = normalizeMac(blockBtn.getAttribute("data-mac"));
        const blocked = blockBtn.classList.contains("device-block");
        const verb = blocked ? "Block" : "Allow";
        const ok = await confirmRouterAction(`${verb} ${mac} on the router? Confirm includes MAC ${mac}.`);
        if (!ok) return;
        try {
          const res = await api("/api/lan/router/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "setClientBlocked",
              mac,
              blocked,
              confirm: mac,
            }),
          });
          alert(res && res.ok ? `${verb} sent` : (res && res.error) || `${verb} failed`);
        } catch (err) {
          alert(err.message || `${verb} failed`);
        }
        return;
      }
      const scanBtn = e.target.closest(".device-scan");
      if (scanBtn) {
        const ip = scanBtn.getAttribute("data-ip");
        if ($("#scanTarget")) $("#scanTarget").value = ip || "";
        setConnView("scan");
        return;
      }
      const filterBtn = e.target.closest(".device-filter");
      if (filterBtn) {
        setConnView("connections");
        return;
      }
      const pingBtn = e.target.closest(".device-ping");
      if (pingBtn) {
        const ip = pingBtn.getAttribute("data-ip");
        pingBtn.disabled = true;
        const meta = $("#devicesMeta");
        if (meta) meta.textContent = `Ping ${ip}…`;
        try {
          const res = await api("/api/lan/devices/ping", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ip }),
          });
          const msg = res.ok
            ? `Ping ${res.ip}: ${res.latency_ms != null ? `${Math.round(res.latency_ms)} ms` : "ok"}`
            : res.error || "Ping failed";
          if (meta) meta.textContent = msg;
          alert(msg);
        } catch (err) {
          alert(err.message || "Ping failed");
        } finally {
          pingBtn.disabled = false;
        }
        return;
      }
      const trBtn = e.target.closest(".device-traceroute");
      if (trBtn) {
        const ip = trBtn.getAttribute("data-ip");
        trBtn.disabled = true;
        const meta = $("#devicesMeta");
        if (meta) meta.textContent = `Traceroute ${ip}…`;
        try {
          const res = await api("/api/lan/devices/traceroute", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ip }),
          });
          const hops = (res.hops || []).map((h) => {
            if (h.timeout || !h.ip) return `${h.hop} *`;
            const rtt = h.rtt_ms != null ? `${Math.round(h.rtt_ms)} ms` : "";
            return `${h.hop} ${h.ip} ${rtt}`.trim();
          });
          const msg = hops.length ? hops.join("\n") : (res.error || "No hops");
          if (meta) meta.textContent = hops.length ? `Traceroute ${res.ip || ip}: ${hops.length} hops` : (res.error || "Traceroute failed");
          alert(msg);
        } catch (err) {
          alert(err.message || "Traceroute failed");
        } finally {
          trBtn.disabled = false;
        }
        return;
      }
    });
    devicesBody.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target.closest("button, input")) return;
      const tr = e.target.closest("tr.device-row");
      if (!tr) return;
      e.preventDefault();
      openDeviceWifiDrawer(tr.getAttribute("data-mac"));
    });
  }
  const drawerClose = $("#deviceWifiDrawerClose");
  if (drawerClose) drawerClose.addEventListener("click", () => closeDeviceWifiDrawer());
  const drawerPing = $("#deviceWifiDrawerPing");
  if (drawerPing) {
    drawerPing.addEventListener("click", async () => {
      const d = deviceByMac(selectedDeviceMac);
      const ip = d && d.ip;
      if (!ip) return;
      drawerPing.disabled = true;
      const meta = $("#devicesMeta");
      if (meta) meta.textContent = `Ping ${ip}…`;
      try {
        const res = await api("/api/lan/devices/ping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ip }),
        });
        const msg = res.ok
          ? `Ping ${res.ip}: ${res.latency_ms != null ? `${Math.round(res.latency_ms)} ms` : "ok"}`
          : res.error || "Ping failed";
        if (meta) meta.textContent = msg;
        alert(msg);
      } catch (err) {
        alert(err.message || "Ping failed");
      } finally {
        drawerPing.disabled = !ip;
      }
    });
  }
  const drawerTrace = $("#deviceWifiDrawerTrace");
  if (drawerTrace) {
    drawerTrace.addEventListener("click", async () => {
      const d = deviceByMac(selectedDeviceMac);
      const ip = d && d.ip;
      if (!ip) return;
      drawerTrace.disabled = true;
      const meta = $("#devicesMeta");
      if (meta) meta.textContent = `Traceroute ${ip}…`;
      try {
        const res = await api("/api/lan/devices/traceroute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ip }),
        });
        const hops = (res.hops || []).map((h) => {
          if (h.timeout || !h.ip) return `${h.hop} *`;
          const rtt = h.rtt_ms != null ? `${Math.round(h.rtt_ms)} ms` : "";
          return `${h.hop} ${h.ip} ${rtt}`.trim();
        });
        const msg = hops.length ? hops.join("\n") : (res.error || "No hops");
        if (meta) meta.textContent = hops.length ? `Traceroute ${res.ip || ip}: ${hops.length} hops` : (res.error || "Traceroute failed");
        alert(msg);
      } catch (err) {
        alert(err.message || "Traceroute failed");
      } finally {
        drawerTrace.disabled = !ip;
      }
    });
  }
  const topoRefresh = $("#topoRefresh");
  if (topoRefresh) topoRefresh.addEventListener("click", () => refreshTopologyPanel());
  const topoStop = $("#topoStop");
  if (topoStop) topoStop.addEventListener("click", () => api("/api/lan/topology/stop"));
  bindTopoPanZoom();
  bindTopoSelect();
  const topoLegend = $("#topoLegend");
  if (topoLegend) bindTooltips(topoLegend);
  const sniffStart = $("#sniffStart");
  if (sniffStart) {
    sniffStart.addEventListener("click", async () => {
      await api("/api/lan/sniffer/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      startSniffPoll();
      refreshSnifferPanel();
    });
  }
  const sniffStop = $("#sniffStop");
  if (sniffStop) {
    sniffStop.addEventListener("click", async () => {
      stopSniffPoll();
      await api("/api/lan/sniffer/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      refreshSnifferPanel();
    });
  }
  const scanRun = $("#scanRun");
  if (scanRun) scanRun.addEventListener("click", () => runScan());
  const nearbyWifiRun = $("#nearbyWifiRun");
  if (nearbyWifiRun) nearbyWifiRun.addEventListener("click", () => runNearbyWifi());
  const scanDiscover = $("#scanDiscover");
  if (scanDiscover) {
    scanDiscover.addEventListener("click", async () => {
      if (!confirm("Run gated subnet discovery? Probes will be suppressed while it runs.")) return;
      const meta = $("#scanMeta");
      if (meta) meta.textContent = "Discovering…";
      try {
        const res = await api("/api/lan/discovery");
        if (meta) {
          meta.textContent = res.ok
            ? `Found ${(res.found || []).length} hosts (active scan)`
            : res.error || "Discovery failed";
        }
      } catch (e) {
        if (meta) meta.textContent = e.message || "Discovery failed";
      }
    });
  }
}

function renderConnAdapters(adapters) {
  const strip = $("#connAdapterStrip");
  if (!strip) return;
  const rows = adapters || [];
  if (!rows.length) {
    strip.innerHTML = `<span class="muted">No adapter stats</span>`;
    return;
  }
  strip.innerHTML = rows.map((a) => {
    const rxB = fmtBytes(a.rx_bytes);
    const txB = fmtBytes(a.tx_bytes);
    const first = a.rx_mbps == null;
    const rates = first
      ? "since last refresh"
      : `↓${fmtMbps(a.rx_mbps)} ↑${fmtMbps(a.tx_mbps)} Mbps`;
    const label = a.name || "Adapter";
    const tip = first
      ? `${label}: ${rxB} received, ${txB} sent (NIC counters). Rate since last refresh — first sample.`
      : `${label}: ${rxB} received, ${txB} sent. ↓${fmtMbps(a.rx_mbps)} ↑${fmtMbps(a.tx_mbps)} Mbps from consecutive snapshots.`;
    return `<span class="meta-chip has-tip" tabindex="0" data-tip-text="${escapeHtml(tip)}"><span class="meta-label">${escapeHtml(label)}</span> ↓${rxB} ↑${txB} · ${rates}</span>`;
  }).join("");
  bindTooltips(strip);
}

const CONN_STATE_TIPS = {
  established: "Established — active connection; both sides can send and receive.",
  listen: "Listen — waiting for incoming connections on this local port.",
  timewait: "TimeWait — recently closed; briefly holding the port so delayed packets don't confuse a new connection.",
  closewait: "CloseWait — remote side closed; this process still needs to close its end.",
  synsent: "SynSent — outgoing connect in progress; waiting for the peer handshake reply.",
  synreceived: "SynReceived — incoming connect in progress; handshake not finished yet.",
  finwait1: "FinWait1 — this side started closing; waiting for the peer to acknowledge.",
  finwait2: "FinWait2 — peer acknowledged our close; waiting for the peer to finish closing.",
  closing: "Closing — both sides closed at nearly the same time; finishing teardown.",
  lastack: "LastAck — waiting for the peer to acknowledge our final close.",
  closed: "Closed — no active connection (socket closed).",
  bound: "Bound — socket bound to a local address/port but not yet listening or connected.",
  deletetcb: "DeleteTCB — TCP control block being deleted (connection teardown).",
};

function tipCellAttr(text) {
  return ` class="has-tip" tabindex="0" data-tip-text="${escapeHtml(text)}"`;
}

function connProtoTip(proto) {
  const p = String(proto || "").toUpperCase();
  if (p === "TCP") return "TCP — Transmission Control Protocol: connection-oriented, reliable ordered delivery.";
  if (p === "UDP") return "UDP — User Datagram Protocol: connectionless datagrams; no delivery guarantee.";
  return p ? `Protocol: ${p}` : "Protocol for this endpoint.";
}

function connStateTip(state, proto) {
  const raw = String(state || "").trim();
  const p = String(proto || "").toUpperCase();
  if (p === "UDP") {
    return raw
      ? `UDP endpoint (shown as ${raw}) — waiting for datagrams on this local port; UDP has no TCP-style connection states.`
      : "UDP endpoint — no TCP-style connection state.";
  }
  const key = raw.toLowerCase().replace(/[\s_-]/g, "");
  if (CONN_STATE_TIPS[key]) return CONN_STATE_TIPS[key];
  return raw
    ? `${raw} — TCP connection state reported by Windows.`
    : "TCP connection state.";
}

function connDeltaClass(r) {
  const d = String(r.delta || r._delta || "").toLowerCase();
  if (d === "new" || r.is_new) return "conn-delta-new";
  if (d === "changed" || d === "state-changed" || r.state_changed) return "conn-delta-changed";
  if (d === "dropped") return "conn-delta-dropped";
  return "";
}

function connRemoteTip(r) {
  const remote = r.remote || "";
  const name = r.remote_name || r.rdns || r.resolved || "";
  const portName = r.portName || r.port_name || "";
  if (!remote || remote === "-") return "Remote address:port — none (typical for UDP / listening sockets).";
  const bits = [`Remote ${remote}`];
  if (name) bits.push(`DNS ${name}`);
  if (portName) bits.push(portName);
  return bits.join(" · ");
}

function renderConnRows(rows) {
  const tbody = $("#connBody");
  if (!tbody) return;
  tbody.innerHTML = (rows || []).map((r) => {
    const proto = r.proto || "";
    const proc = r.process || "?";
    const unresolved = proc === "?";
    const pid = r.pid != null ? String(r.pid) : "-";
    const local = r.local || "";
    const remote = r.remote || "";
    const resolved = r.resolved || "";
    const state = r.state || "";
    const service = r.serviceName || r.service || "";
    const deltaCls = connDeltaClass(r);
    const procTip = unresolved
      ? tipCellAttr(
          "Process name unavailable for this PID (?). Your own processes should resolve without admin; other users or protected system processes may need Run as administrator."
        )
      : tipCellAttr(`Process: ${proc}`);
    const pidTip = tipCellAttr(pid === "-" ? "Process ID unavailable." : `Process ID: ${pid}`);
    const localTip = tipCellAttr(
      local ? `Local address:port — ${local}` : "Local address:port on this machine."
    );
    const remoteLabel = resolved && remote && remote !== "-"
      ? `${remote} (${resolved})`
      : remote;
    return `<tr class="${deltaCls}">
      <td${tipCellAttr(connProtoTip(proto))}>${escapeHtml(proto)}</td>
      <td><span${procTip}>${escapeHtml(proc)}</span></td>
      <td${pidTip}>${escapeHtml(pid)}</td>
      <td${tipCellAttr(service ? `Service: ${service}` : "No Windows service for this process.")}>${escapeHtml(service)}</td>
      <td${localTip}>${escapeHtml(local)}</td>
      <td${tipCellAttr(connRemoteTip(r))}>${escapeHtml(remoteLabel)}</td>
      <td${tipCellAttr(connStateTip(state, proto))}>${escapeHtml(state)}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="7" class="muted">No connections in this snapshot</td></tr>`;
  bindTooltips(tbody);
}

async function refreshConnectionsPanel() {
  const meta = $("#connMeta");
  const refreshBtn = $("#connRefresh");
  const tbody = $("#connBody");
  const table = tbody?.closest("table");
  const establishedOnly = !!$("#connEstablishedOnly")?.checked;
  if (meta) meta.textContent = "Loading…";
  if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="muted">Loading…</td></tr>`;
  if (table) table.setAttribute("aria-busy", "true");
  if (refreshBtn) refreshBtn.disabled = true;
  try {
    const q = establishedOnly ? "?establishedOnly=1" : "";
    const data = await api(`/api/connections/snapshot${q}`);
    renderConnAdapters(data.adapters);
    renderConnRows(data.connections);
    const bits = [];
    if (data.total != null) bits.push(`${data.connections?.length || 0}${data.truncated ? ` of ${data.total}` : ""} rows`);
    if (data.captured_at) bits.push(`captured ${fmtTs(data.captured_at / 1000)}`);
    if (data.warning) bits.push(data.warning);
    if (meta) meta.textContent = bits.join(" · ") || (data.ok ? "Ready" : "Unavailable");
    if (!data.ok && tbody && !(data.connections || []).length) {
      tbody.innerHTML =
        `<tr><td colspan="7" class="muted state-error">${escapeHtml(data.warning || data.error || "Snapshot failed")}</td></tr>`;
    }
  } catch (e) {
    console.error(e);
    if (tbody) {
      tbody.innerHTML =
        `<tr><td colspan="7" class="muted state-error">Load failed: ${escapeHtml(e.message || e)}</td></tr>`;
    }
    if (meta) meta.textContent = "Load failed";
    renderConnAdapters([]);
  } finally {
    if (table) table.removeAttribute("aria-busy");
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

function usageAppsFiltered(apps) {
  const q = ($("#usageSearch")?.value || "").trim().toLowerCase();
  let rows = (apps || []).slice();
  if (q) {
    rows = rows.filter((a) => {
      const name = String(a.name || a.display_name || "").toLowerCase();
      const exe = String(a.exe || a.exe_path || "").toLowerCase();
      const key = String(a.app_key || "").toLowerCase();
      return name.includes(q) || exe.includes(q) || key.includes(q);
    });
  }
  const sort = $("#usageSort")?.value || "rate";
  rows.sort((a, b) => {
    if (sort === "name") {
      return String(a.name || a.display_name || "").localeCompare(String(b.name || b.display_name || ""));
    }
    if (sort === "down") return (b.rate_in_mbps || 0) - (a.rate_in_mbps || 0);
    if (sort === "up") return (b.rate_out_mbps || 0) - (a.rate_out_mbps || 0);
    const ar = (a.rate_in_mbps || 0) + (a.rate_out_mbps || 0);
    const br = (b.rate_in_mbps || 0) + (b.rate_out_mbps || 0);
    return br - ar;
  });
  return rows;
}

function renderUsageLiveRows(apps, { controlEnabled = false } = {}) {
  const tbody = $("#usageLiveBody");
  if (!tbody) return;
  const rows = usageAppsFiltered(apps);
  tbody.innerHTML = rows.map((a) => {
    const key = escapeHtml(a.app_key || a.exe || String(a.pid || ""));
    const label = escapeHtml(a.name || a.display_name || a.exe || a.app_key || "?");
    const ignored = !!a.ignored;
    const blocked = !!a.blocked;
    const exe = a.exe || a.exe_path || "";
    let action = "";
    if (!controlEnabled) {
      action = `<span class="muted">Enable network control in Settings</span>`;
    } else if (blocked) {
      action = `<button type="button" class="btn btn-secondary usage-unblock" data-exe="${escapeHtml(exe)}" data-app-key="${key}">Unblock</button>`;
    } else {
      action = `<button type="button" class="btn btn-secondary usage-block" data-exe="${escapeHtml(exe)}" data-app-key="${key}" ${exe ? "" : "disabled"}>Block</button>`;
    }
    return `<tr data-app-key="${key}">
      <td${tipCellAttr(usageAppTip(a))}>${label}</td>
      <td>${fmtMbps(a.rate_in_mbps)}</td>
      <td>${fmtMbps(a.rate_out_mbps)}</td>
      <td>${fmtBytes(a.bytes_in)}</td>
      <td>${fmtBytes(a.bytes_out)}</td>
      <td><label class="check check-inline"><input type="checkbox" class="usage-ignore" data-app-key="${key}" ${ignored ? "checked" : ""} aria-label="Ignore ${label}" /></label></td>
      <td>${action}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="7" class="muted">No active apps with traffic</td></tr>`;
  bindTooltips(tbody);
}

function usageAppTip(a) {
  const name = a.name || a.display_name || a.app_key || "?";
  const exe = a.exe || a.exe_path || "";
  const bits = [`App: ${name}`];
  if (exe) bits.push(exe);
  if (a.session_origin || a.origin) bits.push(`Session origin: ${a.session_origin || a.origin}`);
  else bits.push("Session totals since helper start (or last refresh if origin not stored).");
  return bits.join(" · ");
}

function resetUsageTrendChart() {
  if (!usageTrendChart) return;
  try {
    usageTrendChart.destroy();
  } catch {
    /* ignore */
  }
  usageTrendChart = null;
}

function ensureUsageTrend(buckets) {
  const ctx = $("#usageTrendChart");
  const empty = $("#usageTrendEmpty");
  const wrap = ctx?.closest(".chart-wrap");
  const rows = buckets || [];
  if (!ctx) return;
  if (!rows.length) {
    resetUsageTrendChart();
    if (wrap) wrap.classList.add("is-empty");
    if (empty) {
      empty.hidden = false;
      empty.setAttribute("aria-hidden", "false");
    }
    return;
  }
  if (wrap) wrap.classList.remove("is-empty");
  if (empty) {
    empty.hidden = true;
    empty.setAttribute("aria-hidden", "true");
  }
  const byTs = new Map();
  for (const r of rows) {
    const ts = r.bucket_ts;
    if (ts == null) continue;
    const prev = byTs.get(ts) || { in: 0, out: 0 };
    prev.in += Number(r.bytes_in || 0);
    prev.out += Number(r.bytes_out || 0);
    byTs.set(ts, prev);
  }
  const sorted = [...byTs.entries()].sort((a, b) => a[0] - b[0]);
  const labels = sorted.map(([ts]) => fmtTs(ts));
  const down = sorted.map(([, v]) => Math.round(v.in / 1024 / 1024));
  const up = sorted.map(([, v]) => Math.round(v.out / 1024 / 1024));
  const yMax = Math.max(1, ...down, ...up) * 1.15;
  if (usageTrendChart) {
    usageTrendChart.data.labels = labels;
    usageTrendChart.data.datasets[0].data = down;
    usageTrendChart.data.datasets[1].data = up;
    usageTrendChart.options.scales.y.suggestedMax = yMax;
    fitChartToBox(usageTrendChart);
    wireUsageChartTip();
    return;
  }
  usageTrendChart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "In (MB)", data: down, borderColor: chartTheme.domain.down, tension: 0.2, pointRadius: 0 },
        { label: "Out (MB)", data: up, borderColor: chartTheme.domain.up, tension: 0.2, pointRadius: 0 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      scales: chartScaleOpts(),
      plugins: { legend: { display: true, position: "bottom" } },
    },
  });
  usageTrendChart.options.scales.y.suggestedMax = yMax;
  fitChartToBox(usageTrendChart);
  wireUsageChartTip();
}

function wireUsageChartTip() {
  if (!usageTrendChart) return;
  wireChartTip(usageTrendChart, (index, chart) => {
    const title = chart.data.labels?.[index] ?? "";
    const lines = (chart.data.datasets || []).map((ds) => {
      const v = ds.data?.[index];
      if (v == null || Number.isNaN(Number(v))) return `${ds.label}: -`;
      return `${ds.label}: ${v} MB`;
    });
    return { title, lines };
  });
}

function paintUsageHelperStatus(st) {
  const el = $("#usageHelperStatus");
  const enableBtn = $("#usageEnableBtn");
  if (!el) return;
  if (!st) {
    el.textContent = "";
    el.className = "muted";
    if (enableBtn) enableBtn.hidden = false;
    return;
  }
  if (st.starting) {
    el.textContent = "Starting elevated helper… approve UAC if prompted.";
    el.className = "muted";
    if (enableBtn) enableBtn.disabled = true;
    return;
  }
  if (enableBtn) enableBtn.disabled = false;
  if (st.elevated && st.connected) {
    el.textContent = "Elevated helper connected — per-app usage active.";
    el.className = "muted state-ok";
    if (enableBtn) enableBtn.hidden = true;
  } else if (st.last_error) {
    el.textContent = st.last_error;
    el.className = "muted state-error";
    if (enableBtn) enableBtn.hidden = false;
  } else if (st.usage_monitoring && !st.connected) {
    el.textContent =
      "Usage was enabled before, but the helper is not running. Click Enable and approve UAC to resume (no per-app bytes until then).";
    el.className = "muted";
    if (enableBtn) enableBtn.hidden = false;
  } else if (st.available === false) {
    el.textContent = "Helper binary not found. Build helper/IdtUsageHelper.";
    el.className = "muted state-error";
    if (enableBtn) enableBtn.hidden = true;
  } else {
    el.textContent = "Enable elevated monitoring to see per-app bytes (UAC required).";
    el.className = "muted";
    if (enableBtn) enableBtn.hidden = false;
  }
}

async function refreshUsagePanel() {
  const statusEl = $("#usageHelperStatus");
  const tbody = $("#usageLiveBody");
  const table = tbody?.closest("table");
  const refreshBtn = $("#usageRefresh");
  const enableBtn = $("#usageEnableBtn");
  if (statusEl && !statusEl.textContent) statusEl.textContent = "Loading…";
  if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="muted">Loading…</td></tr>`;
  if (table) table.setAttribute("aria-busy", "true");
  if (refreshBtn) refreshBtn.disabled = true;
  if (enableBtn) enableBtn.disabled = true;
  try {
    const from = Math.floor(Date.now() / 1000) - 86400;
    const [st, live, hist] = await Promise.all([
      api("/api/usage/status"),
      api("/api/usage/live"),
      api(`/api/usage/history?granularity=hourly&from=${from}`),
    ]);
    paintUsageHelperStatus(st);
    const metaByKey = new Map(
      (hist.apps || []).map((a) => [String(a.app_key), a])
    );
    lastUsageLiveApps = (live.apps || []).map((a) => {
      const meta = metaByKey.get(String(a.app_key));
      return {
        ...a,
        ignored: meta ? !!meta.ignored : !!a.ignored,
        exe_path: a.exe || a.exe_path || (meta && meta.exe_path) || "",
        display_name: a.name || a.display_name || (meta && meta.display_name),
      };
    });
    renderUsageLiveRows(lastUsageLiveApps, {
      controlEnabled: !!st.network_control_enabled,
    });
    ensureUsageTrend(hist.series || hist.buckets || hist.rows || []);
    scheduleChartsResize();
    if (!st.elevated && tbody && !(live.apps || []).length) {
      const err = st.last_error || live.error;
      tbody.innerHTML = err
        ? `<tr><td colspan="7" class="muted state-error">${escapeHtml(err)}</td></tr>`
        : `<tr><td colspan="7" class="muted">Enable elevated monitoring to list per-app traffic.</td></tr>`;
    }
    if (live.error && tbody && !(live.apps || []).length && st.elevated) {
      tbody.innerHTML =
        `<tr><td colspan="7" class="muted state-error">${escapeHtml(live.error)}</td></tr>`;
    }
  } catch (e) {
    console.error(e);
    if (statusEl) {
      statusEl.textContent = e.message || "Failed to load usage";
      statusEl.className = "muted state-error";
    }
    if (tbody) {
      tbody.innerHTML =
        `<tr><td colspan="7" class="muted state-error">Load failed: ${escapeHtml(e.message || e)}</td></tr>`;
    }
    resetUsageTrendChart();
    const empty = $("#usageTrendEmpty");
    if (empty) {
      empty.textContent = "Could not load usage trend.";
      empty.hidden = false;
    }
  } finally {
    if (table) table.removeAttribute("aria-busy");
    if (refreshBtn) refreshBtn.disabled = false;
    if (enableBtn) enableBtn.disabled = false;
  }
}

async function enableUsageMonitoring() {
  const btn = $("#usageEnableBtn");
  if (btn) btn.disabled = true;
  paintUsageHelperStatus({ starting: true });
  try {
    const result = await api("/api/usage/enable");
    if (result && !result.connected) {
      const err =
        result.last_error ||
        "Failed to start IdtUsageHelper (missing resources/helper, UAC cancelled, or pipe timeout).";
      paintUsageHelperStatus({
        available: result.available !== false,
        elevated: false,
        connected: false,
        last_error: err,
      });
      const tbody = $("#usageLiveBody");
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="7" class="muted state-error">${escapeHtml(err)}</td></tr>`;
      }
      return;
    }
    await refreshUsagePanel();
  } catch (e) {
    paintUsageHelperStatus({
      available: true,
      elevated: false,
      last_error: e.message || "Enable failed",
    });
    const tbody = $("#usageLiveBody");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted state-error">${escapeHtml(
        e.message || "Enable failed"
      )}</td></tr>`;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function wireUsageLiveActions() {
  const tbody = $("#usageLiveBody");
  if (!tbody || tbody.dataset.wired) return;
  tbody.dataset.wired = "1";
  tbody.addEventListener("change", async (e) => {
    const cb = e.target.closest(".usage-ignore");
    if (!cb) return;
    const appKey = cb.getAttribute("data-app-key");
    try {
      await api("/api/usage/ignore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ app_key: appKey, ignored: cb.checked }),
      });
    } catch (err) {
      cb.checked = !cb.checked;
      console.error(err);
    }
  });
  tbody.addEventListener("click", async (e) => {
    const blockBtn = e.target.closest(".usage-block");
    const unblockBtn = e.target.closest(".usage-unblock");
    if (!blockBtn && !unblockBtn) return;
    const exe = (blockBtn || unblockBtn).getAttribute("data-exe");
    const appKey = (blockBtn || unblockBtn).getAttribute("data-app-key");
    const name = appKey || exe || "this app";
    if (blockBtn) {
      if (!confirm(`Block network access for ${name}? This adds a firewall rule.`)) return;
      try {
        await api("/api/usage/block", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ exe_path: exe, app_key: appKey }),
        });
        await refreshUsagePanel();
      } catch (err) {
        alert(err.message || "Block failed");
      }
    } else {
      try {
        await api("/api/usage/unblock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ exe_path: exe, app_key: appKey }),
        });
        await refreshUsagePanel();
      } catch (err) {
        alert(err.message || "Unblock failed");
      }
    }
  });
}

function paintSpeedLast(test) {
  if (!test) {
    $("#speedDown").textContent = "-";
    $("#speedUp").textContent = "-";
    $("#speedPing").textContent = "-";
    $("#speedJitter").textContent = "jitter -";
    $("#speedLoss").textContent = "-";
    $("#speedIsp").textContent = "";
    return;
  }
  $("#speedDown").textContent = fmtMbps(test.download_mbps);
  $("#speedUp").textContent = fmtMbps(test.upload_mbps);
  $("#speedPing").textContent = test.ping_ms != null ? Number(test.ping_ms).toFixed(1) : "-";
  $("#speedJitter").textContent = test.jitter_ms != null ? `jitter ${Number(test.jitter_ms).toFixed(1)} ms` : "jitter -";
  $("#speedLoss").textContent = test.packet_loss != null ? `${Number(test.packet_loss).toFixed(2)}%` : "-";
  const bits = [];
  if (test.isp) bits.push(test.isp);
  if (test.server_name) bits.push(test.server_name);
  $("#speedIsp").textContent = bits.join(" · ");
}

function renderSpeedHistory(rows) {
  const tbody = $("#speedHistoryBody");
  tbody.innerHTML = (rows || []).map((t) => {
    const safeUrl = safeHttpsUrl(t.result_url);
    const link = safeUrl
      ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noreferrer noopener">result</a>`
      : "";
    const server = [t.server_name, t.server_location].filter(Boolean).join(" · ");
    return `<tr>
      <td>${fmtTs(t.tested_at)}</td>
      <td>${fmtMbps(t.download_mbps)}</td>
      <td>${fmtMbps(t.upload_mbps)}</td>
      <td>${t.ping_ms != null ? Number(t.ping_ms).toFixed(1) : "-"}</td>
      <td>${t.jitter_ms != null ? Number(t.jitter_ms).toFixed(1) : "-"}</td>
      <td>${t.packet_loss != null ? Number(t.packet_loss).toFixed(2) + "%" : "-"}</td>
      <td>${escapeHtml(server)}</td>
      <td>${link}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="8" class="muted">No speed tests yet</td></tr>`;
  bindSpeedHistoryTips(tbody);
}

function bindSpeedHistoryTips(tbody) {
  if (!tbody) return;
  tbody.querySelectorAll("tr").forEach((tr) => {
    const tds = tr.querySelectorAll("td");
    if (tds.length < 8) return;
    const server = (tds[6].textContent || "").trim();
    const jitter = (tds[4].textContent || "").trim();
    const loss = (tds[5].textContent || "").trim();
    const link = tds[7].querySelector("a");
    tds[6].classList.add("has-tip");
    tds[6].tabIndex = 0;
    tds[6].setAttribute("data-tip-text", server ? `Ookla server: ${server}` : "No server recorded.");
    tds[4].classList.add("has-tip");
    tds[4].tabIndex = 0;
    tds[4].setAttribute("data-tip-text", `Jitter ${jitter || "-"} ms on this test.`);
    tds[5].classList.add("has-tip");
    tds[5].tabIndex = 0;
    tds[5].setAttribute("data-tip-text", `Packet loss ${loss || "-"}.`);
    if (link) {
      link.classList.add("has-tip");
      link.setAttribute("data-tip-text", `Result URL: ${link.href}`);
    }
  });
  bindTooltips(tbody);
}

async function refreshSpeed() {
  const statusEl = $("#speedStatus");
  const runBtn = $("#speedRunBtn");
  const installBtn = $("#speedInstallBtn");
  const tbody = $("#speedHistoryBody");
  const table = tbody?.closest("table");
  const trendWrap = $("#speedTrendChart")?.closest(".chart-wrap");
  const trendEmpty = $("#speedTrendEmpty");

  if (!speedRunning) {
    statusEl.textContent = "Loading…";
    statusEl.className = "muted";
  }
  if (runBtn && !speedRunning) runBtn.disabled = true;
  if (installBtn) installBtn.disabled = true;
  if (tbody) tbody.innerHTML = `<tr><td colspan="8" class="muted">Loading…</td></tr>`;
  if (table) table.setAttribute("aria-busy", "true");

  try {
    const [st, hist] = await Promise.all([
      api("/api/speedtest/status"),
      api("/api/speedtest/history?limit=50"),
    ]);
    paintSpeedLast(hist.latest);
    renderSpeedHistory(hist.tests || []);
    ensureSpeedTrend(hist.tests || []);
    scheduleChartsResize();
    if (hist && hist.error && tbody && !(hist.tests || []).length) {
      tbody.innerHTML =
        `<tr><td colspan="8" class="muted state-error">History temporarily unavailable: ${escapeHtml(hist.error)}</td></tr>`;
    }
    if (!speedRunning) {
      if (st.available) {
        statusEl.textContent = hist && hist.error
          ? `CLI ready · history sync delayed`
          : `CLI ready${st.path ? ` · ${st.path}` : ""}`;
        statusEl.className = hist && hist.error ? "muted" : "muted state-ok";
      } else {
        statusEl.textContent = st.install_hint || "Speedtest CLI not found";
        statusEl.className = "muted";
      }
    }
    const runDisabled = speedRunning || !st.available;
    $("#speedRunBtn").disabled = runDisabled;
    const emptyRunBtn = trendEmpty?.querySelector('[data-trigger-click="speedRunBtn"]');
    if (emptyRunBtn) emptyRunBtn.disabled = runDisabled;
    $("#speedInstallBtn").hidden = !!st.available;
  } catch (e) {
    if (!speedRunning) {
      statusEl.textContent = e.message || "Failed to load speed data";
      statusEl.className = "muted state-error";
    }
    if (tbody) {
      tbody.innerHTML =
        `<tr><td colspan="8" class="muted state-error">Load failed: ${escapeHtml(e.message || e)}</td></tr>`;
    }
    if (speedTrendChart) {
      resetSpeedTrendChart();
    }
    if (trendWrap) trendWrap.classList.add("is-empty");
    if (trendEmpty) {
      const msg = trendEmpty.querySelector("p");
      if (msg) msg.textContent = "Could not load throughput trend.";
      trendEmpty.hidden = false;
      trendEmpty.setAttribute("aria-hidden", "false");
    }
    hideChartTip();
    if (runBtn && !speedRunning) runBtn.disabled = false;
    const emptyRunBtnErr = trendEmpty?.querySelector('[data-trigger-click="speedRunBtn"]');
    if (emptyRunBtnErr && runBtn) emptyRunBtnErr.disabled = runBtn.disabled;
    if (installBtn) installBtn.disabled = false;
  } finally {
    if (table) table.removeAttribute("aria-busy");
  }
}

async function runSpeedTest() {
  if (speedRunning) return;
  speedRunning = true;
  const statusEl = $("#speedStatus");
  const runBtn = $("#speedRunBtn");
  const cancelBtn = $("#speedCancelBtn");
  runBtn.disabled = true;
  const emptyRunBtn = $("#speedTrendEmpty")?.querySelector('[data-trigger-click="speedRunBtn"]');
  if (emptyRunBtn) emptyRunBtn.disabled = true;
  cancelBtn.hidden = false;
  statusEl.textContent = "Running Ookla Speedtest... this can take about 20-60 seconds";
  statusEl.className = "muted";
  try {
    const data = await api("/api/speedtest/run");
    paintSpeedLast(data.test);
    statusEl.textContent = "Test complete";
    statusEl.className = "muted state-ok";
    await refreshSpeed();
    paintProvider(
      data.test
        ? {
            isp: data.test.isp,
            server_name: data.test.server_name,
            server_location: data.test.server_location,
            ping_ms: data.test.ping_ms,
            tested_at: data.test.tested_at,
          }
        : null
    );
  } catch (e) {
    statusEl.textContent = e.message || "Speed test failed";
    statusEl.className = "muted state-error";
    await refreshSpeed();
  } finally {
    speedRunning = false;
    cancelBtn.hidden = true;
    runBtn.disabled = false;
    if (emptyRunBtn) emptyRunBtn.disabled = false;
  }
}

const ROUTER_TARGETS_CAP = 4;
const ROUTER_VENDORS = ["asuswrt", "nighthawk", "unifi", "omada"];

function normalizeRouterVendor(v) {
  const s = String(v || "").trim().toLowerCase();
  return ROUTER_VENDORS.includes(s) ? s : "asuswrt";
}

function vendorWriteCaps(vendor) {
  const v = normalizeRouterVendor(vendor);
  if (v === "omada") return { setClientBlocked: true, setGuestWifi: false };
  if (v === "asuswrt" || v === "nighthawk" || v === "unifi") {
    return { setClientBlocked: true, setGuestWifi: true };
  }
  return { setClientBlocked: false, setGuestWifi: false };
}

function parseSettingsRouterTargets(s) {
  let arr = [];
  try {
    const raw = s && s.router_targets_json;
    arr = typeof raw === "string" ? JSON.parse(raw) : Array.isArray(raw) ? raw : [];
  } catch {
    arr = [];
  }
  if (!Array.isArray(arr) || !arr.length) {
    return [
      {
        id: "default",
        vendor: normalizeRouterVendor(s && s.router_vendor),
        host: (s && s.router_host) || "",
        user: (s && s.router_user) || "admin",
        port: (s && s.router_port) || "",
        https: !!(s && s.router_https),
        enabled: true,
      },
    ];
  }
  return arr.slice(0, ROUTER_TARGETS_CAP);
}

function newRouterTargetId() {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function routerTargetRowHtml(t) {
  const id = escapeHtml(t.id || "default");
  const vendor = normalizeRouterVendor(t.vendor);
  const host = escapeHtml(t.host || "");
  const user = escapeHtml(t.user || "admin");
  const port = escapeHtml(t.port || "");
  const https = t.https ? "checked" : "";
  const enabled = t.enabled === false ? "" : "checked";
  const sshUser = escapeHtml(t.ssh_user || "");
  const sshKey = escapeHtml(t.ssh_key_path || "");
  const sshIfaces = escapeHtml(t.ssh_ifaces || "");
  const sshHidden = vendor === "asuswrt" ? "" : " hidden";
  const keyHidden = vendor === "unifi" ? "" : " hidden";
  const vendorOpts = [
    ["asuswrt", "ASUS / Merlin / AiMesh"],
    ["nighthawk", "Netgear Nighthawk / Orbi"],
    ["unifi", "UniFi"],
    ["omada", "TP-Link Omada"],
  ]
    .map(([val, label]) => `<option value="${val}"${vendor === val ? " selected" : ""}>${label}</option>`)
    .join("");
  return `<div class="router-target" data-target-id="${id}" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(11rem,1fr));gap:0.85rem 1.1rem;border:1px solid var(--border);border-radius:var(--radius);padding:0.75rem;">
    <label>Vendor
      <select data-field="vendor">
        ${vendorOpts}
      </select>
    </label>
    <label>Host
      <input type="text" data-field="host" maxlength="253" placeholder="blank = detected gateway" autocomplete="off" value="${host}" />
    </label>
    <label class="check">
      <input type="checkbox" data-field="https" ${https} />
      <span class="check-text">HTTPS</span>
    </label>
    <label>Username
      <input type="text" data-field="user" maxlength="64" placeholder="admin" autocomplete="off" value="${user}" />
    </label>
    <label>Password
      <input type="password" data-field="password" maxlength="256" autocomplete="off" placeholder="unchanged if blank" />
    </label>
    <label class="unifi-apikey"${keyHidden}>API key (UniFi)
      <input type="password" data-field="api_key" maxlength="256" autocomplete="off" placeholder="unchanged if blank" />
    </label>
    <label>Port (blank = vendor default)
      <input type="text" data-field="port" maxlength="5" placeholder="auto" inputmode="numeric" autocomplete="off" value="${port}" />
    </label>
    <label class="check">
      <input type="checkbox" data-field="enabled" ${enabled} />
      <span class="check-text">Enabled</span>
    </label>
    <div class="asus-ssh"${sshHidden} style="grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fill,minmax(11rem,1fr));gap:0.85rem 1.1rem;">
      <p class="field-hint" style="grid-column:1/-1">Merlin airtime via OpenSSH key (no password). Blank ifaces = eth6,eth5,wl1,wl0.</p>
      <label>SSH user
        <input type="text" data-field="ssh_user" maxlength="64" placeholder="blank = HTTP username" autocomplete="off" value="${sshUser}" />
      </label>
      <label class="wide">SSH key path
        <input type="text" data-field="ssh_key_path" maxlength="512" placeholder="C:\\Users\\you\\.ssh\\id_ed25519" autocomplete="off" value="${sshKey}" />
      </label>
      <label>SSH ifaces
        <input type="text" data-field="ssh_ifaces" maxlength="128" placeholder="eth6,eth5,wl1,wl0" autocomplete="off" value="${sshIfaces}" />
      </label>
    </div>
    <div class="settings-actions">
      <button type="button" class="btn btn-secondary router-target-test">Test</button>
      <button type="button" class="btn btn-secondary router-target-remove">Remove</button>
      <span class="muted router-target-test-msg" aria-live="polite"></span>
    </div>
  </div>`;
}

function syncRouterTargetAddBtn() {
  const list = $("#routerTargetsList");
  const addBtn = $("#routerTargetAddBtn");
  if (!addBtn || !list) return;
  addBtn.disabled = list.querySelectorAll("[data-target-id]").length >= ROUTER_TARGETS_CAP;
}

function renderRouterTargets(s) {
  const list = $("#routerTargetsList");
  if (!list) return;
  const targets = parseSettingsRouterTargets(s || {});
  list.innerHTML = targets.map(routerTargetRowHtml).join("");
  syncRouterTargetAddBtn();
  syncRouterWriteUi();
}

function syncRouterWriteUi() {
  const form = $("#settingsForm");
  const writesOn = !!(form && form.router_writes_enabled && form.router_writes_enabled.checked);
  const { targets } = collectRouterTargetsFromForm();
  let guest = false;
  for (const t of targets) {
    if (t.enabled === false) continue;
    if (vendorWriteCaps(t.vendor).setGuestWifi) guest = true;
  }
  const box = $("#routerGuestWifi");
  if (box) box.hidden = !(writesOn && guest);
}

function collectRouterTargetsFromForm() {
  const list = $("#routerTargetsList");
  const targets = [];
  const secrets = {};
  if (!list) return { targets, secrets };
  for (const row of list.querySelectorAll("[data-target-id]")) {
    if (targets.length >= ROUTER_TARGETS_CAP) break;
    const id = String(row.getAttribute("data-target-id") || "").trim();
    if (!id) continue;
    const vendorEl = row.querySelector("[data-field=vendor]");
    const hostEl = row.querySelector("[data-field=host]");
    const userEl = row.querySelector("[data-field=user]");
    const portEl = row.querySelector("[data-field=port]");
    const httpsEl = row.querySelector("[data-field=https]");
    const enabledEl = row.querySelector("[data-field=enabled]");
    const passEl = row.querySelector("[data-field=password]");
    const vendor = normalizeRouterVendor(vendorEl && vendorEl.value);
    const rowObj = {
      id,
      vendor,
      host: hostEl ? hostEl.value.trim() : "",
      user: userEl ? userEl.value.trim() || "admin" : "admin",
      port: portEl ? portEl.value.trim() : "",
      https: !!(httpsEl && httpsEl.checked),
      enabled: enabledEl ? !!enabledEl.checked : true,
    };
    if (vendor === "asuswrt") {
      const sshUserEl = row.querySelector("[data-field=ssh_user]");
      const sshKeyEl = row.querySelector("[data-field=ssh_key_path]");
      const sshIfacesEl = row.querySelector("[data-field=ssh_ifaces]");
      const ssh_user = sshUserEl ? sshUserEl.value.trim() : "";
      const ssh_key_path = sshKeyEl ? sshKeyEl.value.trim() : "";
      const ssh_ifaces = sshIfacesEl ? sshIfacesEl.value.trim() : "";
      if (ssh_user) rowObj.ssh_user = ssh_user;
      if (ssh_key_path) rowObj.ssh_key_path = ssh_key_path;
      if (ssh_ifaces) rowObj.ssh_ifaces = ssh_ifaces;
    }
    targets.push(rowObj);
    const keyEl = row.querySelector("[data-field=api_key]");
    secrets[id] = { password: passEl ? passEl.value.trim() : "", api_key: keyEl ? keyEl.value.trim() : "" };
  }
  return { targets, secrets };
}

async function loadSettings() {
  const form = $("#settingsForm");
  if (!form) return;
  const s = await api("/api/settings");
  form.poll_interval_s.value = s.poll_interval_s;
  form.debounce_fail_count.value = s.debounce_fail_count;
  form.probe_retention_days.value = s.probe_retention_days ?? 14;
  form.autostart.checked = !!s.autostart;
  form.toast_alerts.checked = !!s.toast_alerts;
  if (form.minimize_to_tray) {
    form.minimize_to_tray.checked = s.minimize_to_tray !== false;
  }
  if (form.widget_enabled) form.widget_enabled.checked = !!s.widget_enabled;
  if (form.widget_always_on_top) {
    form.widget_always_on_top.checked = s.widget_always_on_top !== false;
  }
  const widgetModKeys = ["headline", "layers", "metrics", "quality", "streak", "recent", "quiet", "speed"];
  const widgetModDefaults = {
    headline: true,
    layers: true,
    metrics: true,
    quality: false,
    streak: false,
    recent: false,
    quiet: false,
    speed: true,
  };
  let widgetMods = {};
  try {
    widgetMods = JSON.parse(s.widget_modules_json || "{}") || {};
  } catch {
    widgetMods = {};
  }
  for (const k of widgetModKeys) {
    const el = form[`widget_mod_${k}`];
    if (!el) continue;
    el.checked = Object.prototype.hasOwnProperty.call(widgetMods, k)
      ? !!widgetMods[k]
      : widgetModDefaults[k];
  }
  if (form.connections_enabled) {
    form.connections_enabled.checked = s.connections_enabled !== false;
  }
  if (form.connections_resolve_dns) {
    form.connections_resolve_dns.checked = !!s.connections_resolve_dns;
  }
  const toolbarResolve = $("#connResolveDns");
  if (toolbarResolve) toolbarResolve.checked = !!s.connections_resolve_dns;
  if (form.usage_monitoring) {
    form.usage_monitoring.checked = !!s.usage_monitoring;
  }
  if (form.network_control_enabled) {
    form.network_control_enabled.checked = !!s.network_control_enabled;
  }
  const boolKeys = [
    "lan_devices_enabled",
    "lan_new_device_toast",
    "snmp_enabled",
    "sniffer_enabled",
    "sniffer_always_on",
    "lan_active_discovery",
    "router_poll_enabled",
    "router_writes_enabled",
    "router_webhook_auto_new",
    "influx_enabled",
    "es_enabled",
    "prom_metrics_enabled",
    "http_api_enabled",
    "auto_traceroute_on_outage",
  ];
  for (const k of boolKeys) {
    if (form[k]) form[k].checked = k === "lan_devices_enabled" ? s[k] !== false : !!s[k];
  }
  const strKeys = [
    "snmp_community",
    "snmp_targets",
    "notify_webhooks_json",
    "notify_quiet_hours_json",
    "router_webhook_url",
    "router_webhook_template",
    "influx_url",
    "influx_token",
    "influx_org",
    "influx_bucket",
    "es_url",
    "es_api_key",
    "http_api_token",
    "monitors_json",
    "telegram_bot_token",
    "telegram_chat_id",
    "ntfy_host",
    "ntfy_topic",
    "email_smtp_host",
    "email_smtp_user",
    "email_from",
    "email_to",
    "email_smtp_pass",
    "traceroute_target",
    "heartbeat_url",
    "heartbeat_token",
    "ui_mode",
    "ui_theme",
  ];
  for (const k of strKeys) {
    if (form[k]) form[k].value = s[k] != null ? s[k] : "";
  }
  const numKeys = [
    "speedtest_interval_min",
    "traceroute_interval_min",
    "traceroute_retention_days",
    "heartbeat_interval_min",
    "router_interval_s",
    "degradation_loss_pct",
    "degradation_latency_ms",
    "degradation_jitter_ms",
    "widget_fill_pct",
    "widget_width",
    "widget_height",
  ];
  for (const k of numKeys) {
    if (form[k]) form[k].value = s[k] != null ? s[k] : "";
  }
  applyUiMode(s.ui_mode || "advanced");
  applyUiTheme(s.ui_theme || "dark");
  if (form.email_smtp_port) {
    form.email_smtp_port.value = s.email_smtp_port || "587";
  }
  if (form.lan_discovery_interval_min) {
    form.lan_discovery_interval_min.value = s.lan_discovery_interval_min ?? 15;
  }
  if (form.router_interval_s) {
    form.router_interval_s.value = s.router_interval_s ?? 30;
  }
  renderRouterTargets(s);
  syncRouterWriteUi();
  for (const id of ["routerGuest24", "routerGuest5", "routerGuest6"]) {
    const el = $(`#${id}`);
    if (el) el.checked = false;
  }
  applyUsageCapsAlertsToForm(form, s);
  applyWifiAlertsToForm(form, s);
  form.wan_targets.value = s.wan_targets || "";
  form.dns_resolver.value = s.dns_resolver || "";
  form.http_url.value = s.http_url || "";
  try {
    const st = await api("/api/status");
    if (form.paused) form.paused.checked = !!st.paused;
  } catch {
    /* ignore */
  }
}

const MIB = 1024 * 1024;

function parseUsageJson(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function bytesToMibInput(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "";
  return String(Math.round(n / MIB));
}

function mibInputToBytes(el) {
  if (!el || el.value === "" || el.value == null) return null;
  const n = Number(el.value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * MIB);
}

function applyUsageCapsAlertsToForm(form, s) {
  const caps = parseUsageJson(s.usage_caps_json);
  const alerts = parseUsageJson(s.usage_alerts_json);
  if (form.usage_cap_global_daily_mib) {
    form.usage_cap_global_daily_mib.value = bytesToMibInput(caps.global_daily_bytes);
  }
  if (form.usage_cap_global_monthly_mib) {
    form.usage_cap_global_monthly_mib.value = bytesToMibInput(caps.global_monthly_bytes);
  }
  if (form.usage_cap_auto_block) {
    form.usage_cap_auto_block.checked = !!caps.auto_block;
  }
  const apps = caps.apps && typeof caps.apps === "object" ? caps.apps : {};
  const appKeys = Object.keys(apps);
  const appKey = appKeys[0] || "";
  const appSpec = appKey ? apps[appKey] || {} : {};
  if (form.usage_cap_app_key) form.usage_cap_app_key.value = appKey;
  if (form.usage_cap_app_daily_mib) {
    form.usage_cap_app_daily_mib.value = bytesToMibInput(appSpec.daily_bytes);
  }
  if (form.usage_cap_app_exe) form.usage_cap_app_exe.value = appSpec.exe_path || "";
  const rules = Array.isArray(alerts.rules) ? alerts.rules : [];
  const globalRule = rules.find((r) => r && !r.app_key) || null;
  const appRule = rules.find((r) => r && r.app_key) || null;
  if (form.usage_alert_global_daily_mib) {
    form.usage_alert_global_daily_mib.value = bytesToMibInput(globalRule && globalRule.daily_bytes);
  }
  if (form.usage_alert_app_key) {
    form.usage_alert_app_key.value = (appRule && appRule.app_key) || "";
  }
  if (form.usage_alert_app_daily_mib) {
    form.usage_alert_app_daily_mib.value = bytesToMibInput(appRule && appRule.daily_bytes);
  }
}

function buildUsageCapsAlertsFromForm(form) {
  const caps = {};
  const gDay = mibInputToBytes(form.usage_cap_global_daily_mib);
  const gMon = mibInputToBytes(form.usage_cap_global_monthly_mib);
  if (gDay != null) caps.global_daily_bytes = gDay;
  if (gMon != null) caps.global_monthly_bytes = gMon;
  if (form.usage_cap_auto_block && form.usage_cap_auto_block.checked) {
    caps.auto_block = true;
  }
  const appKey = form.usage_cap_app_key ? String(form.usage_cap_app_key.value || "").trim() : "";
  if (appKey) {
    const spec = {};
    const d = mibInputToBytes(form.usage_cap_app_daily_mib);
    if (d != null) spec.daily_bytes = d;
    const exe = form.usage_cap_app_exe ? String(form.usage_cap_app_exe.value || "").trim() : "";
    if (exe) spec.exe_path = exe;
    if (form.usage_cap_auto_block && form.usage_cap_auto_block.checked) {
      spec.auto_block = true;
    }
    caps.apps = { [appKey]: spec };
  }
  const rules = [];
  const alertGlobal = mibInputToBytes(form.usage_alert_global_daily_mib);
  if (alertGlobal != null) {
    rules.push({ id: "global_daily", daily_bytes: alertGlobal, enabled: true });
  }
  const alertAppKey = form.usage_alert_app_key
    ? String(form.usage_alert_app_key.value || "").trim()
    : "";
  const alertAppBytes = mibInputToBytes(form.usage_alert_app_daily_mib);
  if (alertAppKey && alertAppBytes != null) {
    rules.push({
      id: `app_${alertAppKey}`,
      app_key: alertAppKey,
      daily_bytes: alertAppBytes,
      enabled: true,
    });
  }
  return {
    usage_caps_json: caps,
    usage_alerts_json: rules.length ? { rules } : {},
  };
}

function applyWifiAlertsToForm(form, s) {
  let cfg = {};
  try {
    const raw = s && s.wifi_alerts_json;
    cfg = typeof raw === "string" ? JSON.parse(raw || "{}") : raw && typeof raw === "object" ? raw : {};
  } catch {
    cfg = {};
  }
  if (form.wifi_alerts_enabled) form.wifi_alerts_enabled.checked = !!cfg.enabled;
  if (form.wifi_alerts_rssi_dbm) {
    form.wifi_alerts_rssi_dbm.value = cfg.rssi_dbm != null && cfg.rssi_dbm !== "" ? String(cfg.rssi_dbm) : "";
  }
  if (form.wifi_alerts_signal_pct) {
    form.wifi_alerts_signal_pct.value =
      cfg.signal_pct != null && cfg.signal_pct !== "" ? String(cfg.signal_pct) : "";
  }
  if (form.wifi_alerts_debounce_n) {
    form.wifi_alerts_debounce_n.value = cfg.debounce_n != null ? String(cfg.debounce_n) : "3";
  }
  if (form.wifi_alerts_macs) {
    form.wifi_alerts_macs.value = Array.isArray(cfg.macs) ? cfg.macs.join(", ") : "";
  }
}

function buildWifiAlertsFromForm(form) {
  const macsRaw = form.wifi_alerts_macs ? String(form.wifi_alerts_macs.value || "") : "";
  const macs = macsRaw
    .split(/[\s,]+/)
    .map((m) => m.trim())
    .filter(Boolean);
  const rssiEl = form.wifi_alerts_rssi_dbm;
  const pctEl = form.wifi_alerts_signal_pct;
  const nEl = form.wifi_alerts_debounce_n;
  const rssi = rssiEl && rssiEl.value !== "" ? Number(rssiEl.value) : null;
  const pct = pctEl && pctEl.value !== "" ? Number(pctEl.value) : null;
  let debounce_n = nEl && nEl.value !== "" ? Number(nEl.value) : 3;
  if (!Number.isFinite(debounce_n)) debounce_n = 3;
  return {
    enabled: !!(form.wifi_alerts_enabled && form.wifi_alerts_enabled.checked),
    rssi_dbm: Number.isFinite(rssi) ? rssi : null,
    signal_pct: Number.isFinite(pct) ? pct : null,
    debounce_n,
    macs,
  };
}

function setupForms() {
  $("#historyFilters").addEventListener("submit", (e) => {
    e.preventDefault();
    refreshHistory();
  });
  const histReset = $("#historyReset");
  if (histReset) {
    histReset.addEventListener("click", () => {
      defaultHistoryRange();
      refreshHistory();
    });
  }
  const patterns = $("#patternsFilters");
  if (patterns) {
    patterns.addEventListener("submit", (e) => {
      e.preventDefault();
      refreshLongest();
    });
  }
  const slog = $("#systemLogsFilters");
  if (slog) {
    slog.addEventListener("submit", (e) => {
      e.preventDefault();
      refreshSystemLogs({ refresh: false });
    });
  }
  const slogRefresh = $("#systemLogsRefresh");
  if (slogRefresh) {
    slogRefresh.addEventListener("click", () => refreshSystemLogs({ refresh: true }));
  }
  const runBtn = $("#speedRunBtn");
  if (runBtn) runBtn.addEventListener("click", () => runSpeedTest());
  for (const btn of [$("#staleRestartMonitor"), $("#settingsRestartMonitor")]) {
    if (!btn) continue;
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await api("/api/monitor/restart");
      } catch (err) {
        console.error("monitor restart failed", err);
      } finally {
        btn.disabled = false;
      }
      await refreshStatus();
      await refreshSummary();
    });
  }
  for (const btn of [$("#staleRestartApp"), $("#settingsRestartApp")]) {
    if (!btn) continue;
    btn.addEventListener("click", async () => {
      if (!confirm("Restart Internet Downtime Tracker now?")) return;
      try {
        await api("/api/app/restart");
      } catch (err) {
        console.error("app restart failed", err);
      }
    });
  }
  const cancelBtn = $("#speedCancelBtn");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", async () => {
      try {
        await api("/api/speedtest/cancel");
        $("#speedStatus").textContent = "Cancelled";
      } catch (_) { /* ignore */ }
    });
  }
  const installBtn = $("#speedInstallBtn");
  if (installBtn) {
    installBtn.addEventListener("click", async () => {
      installBtn.disabled = true;
      $("#speedStatus").textContent = "Downloading official Ookla CLI…";
      try {
        await api("/api/speedtest/install");
        $("#speedStatus").textContent = "CLI installed";
        $("#speedStatus").className = "muted state-ok";
        await refreshSpeed();
      } catch (e) {
        $("#speedStatus").textContent = e.message || "Install failed";
        $("#speedStatus").className = "muted state-error";
      } finally {
        installBtn.disabled = false;
      }
    });
  }
  const csvBtn = $("#exportCsvBtn");
  if (csvBtn) {
    csvBtn.addEventListener("click", async () => {
      const msg = $("#evidenceMsg");
      csvBtn.disabled = true;
      csvBtn.setAttribute("aria-busy", "true");
      if (msg) msg.textContent = "Exporting CSV...";
      try {
        const res = await api("/api/export/outages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        if (msg) msg.textContent = res.path ? `Saved ${res.path}` : "Exported";
      } catch (err) {
        if (msg) msg.textContent = "CSV export failed";
      } finally {
        csvBtn.disabled = false;
        csvBtn.removeAttribute("aria-busy");
      }
    });
  }
  const reportBtn = $("#exportReportBtn");
  if (reportBtn) {
    reportBtn.addEventListener("click", async () => {
      const msg = $("#evidenceMsg");
      reportBtn.disabled = true;
      reportBtn.setAttribute("aria-busy", "true");
      if (msg) msg.textContent = "Opening report...";
      try {
        const res = await api("/api/export/report", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        if (msg) msg.textContent = res.path ? "Report opened" : "Report ready";
      } catch (err) {
        if (msg) msg.textContent = "Report failed";
      } finally {
        reportBtn.disabled = false;
        reportBtn.removeAttribute("aria-busy");
      }
    });
  }
  const routerTargetsList = $("#routerTargetsList");
  if (routerTargetsList) {
    routerTargetsList.addEventListener("change", (ev) => {
      const sel = ev.target.closest("[data-field=vendor]");
      if (!sel) return;
      const row = sel.closest("[data-target-id]");
      const ssh = row && row.querySelector(".asus-ssh");
      if (ssh) ssh.hidden = sel.value !== "asuswrt";
      const key = row && row.querySelector(".unifi-apikey");
      if (key) key.hidden = sel.value !== "unifi";
      syncRouterWriteUi();
    });
    routerTargetsList.addEventListener("click", async (ev) => {
      const testBtn = ev.target.closest(".router-target-test");
      const removeBtn = ev.target.closest(".router-target-remove");
      const row = ev.target.closest("[data-target-id]");
      if (removeBtn && row) {
        const list = $("#routerTargetsList");
        if (list && list.querySelectorAll("[data-target-id]").length <= 1) return;
        row.remove();
        syncRouterTargetAddBtn();
        syncRouterWriteUi();
        return;
      }
      if (!testBtn || !row) return;
      const msg = row.querySelector(".router-target-test-msg");
      const id = row.getAttribute("data-target-id");
      testBtn.disabled = true;
      try {
        const fn = window.idt && window.idt.lanRouterTest;
        const res =
          typeof fn === "function" ? await fn(id) : { ok: false, error: "not implemented" };
        if (msg) {
          msg.textContent = res && res.ok ? "Connected" : (res && res.error) || "not implemented";
          msg.className = res && res.ok ? "muted state-ok router-target-test-msg" : "muted state-error router-target-test-msg";
        }
      } catch (err) {
        if (msg) {
          msg.textContent = err.message || "not implemented";
          msg.className = "muted state-error router-target-test-msg";
        }
      } finally {
        testBtn.disabled = false;
      }
    });
  }
  const routerAddBtn = $("#routerTargetAddBtn");
  if (routerAddBtn) {
    routerAddBtn.addEventListener("click", () => {
      const list = $("#routerTargetsList");
      if (!list || list.querySelectorAll("[data-target-id]").length >= ROUTER_TARGETS_CAP) return;
      list.insertAdjacentHTML(
        "beforeend",
        routerTargetRowHtml({
          id: newRouterTargetId(),
          vendor: "asuswrt",
          host: "",
          user: "admin",
          port: "",
          https: false,
          enabled: true,
        })
      );
      syncRouterTargetAddBtn();
      syncRouterWriteUi();
    });
  }
  const writesEl = document.querySelector('[name="router_writes_enabled"]');
  if (writesEl) writesEl.addEventListener("change", () => syncRouterWriteUi());
  const guestBox = $("#routerGuestWifi");
  if (guestBox) {
    guestBox.addEventListener("change", async (ev) => {
      const el = ev.target.closest("[data-band]");
      if (!el || el.type !== "checkbox") return;
      const band = el.getAttribute("data-band");
      const enabled = el.checked;
      const ok = await confirmRouterAction(
        `Turn guest ${band} GHz ${enabled ? "on" : "off"}? Confirm includes band ${band}.`
      );
      if (!ok) {
        el.checked = !enabled;
        return;
      }
      try {
        const res = await api("/api/lan/router/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "setGuestWifi",
            band,
            enabled,
            confirm: band,
          }),
        });
        if (!res || !res.ok) {
          el.checked = !enabled;
          alert((res && res.error) || "Guest SSID change failed");
        }
      } catch (err) {
        el.checked = !enabled;
        alert(err.message || "Guest SSID change failed");
      }
    });
  }
  $("#settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const usageJson = buildUsageCapsAlertsFromForm(form);
    const wifiAlerts = buildWifiAlertsFromForm(form);
    const routerTargets = collectRouterTargetsFromForm();
    const body = {
      poll_interval_s: Number(form.poll_interval_s.value),
      debounce_fail_count: Number(form.debounce_fail_count.value),
      probe_retention_days: Number(form.probe_retention_days.value),
      autostart: form.autostart.checked,
      toast_alerts: form.toast_alerts.checked,
      minimize_to_tray: form.minimize_to_tray
        ? form.minimize_to_tray.checked
        : true,
      widget_enabled: !!(form.widget_enabled && form.widget_enabled.checked),
      widget_always_on_top: form.widget_always_on_top
        ? form.widget_always_on_top.checked
        : true,
      widget_fill_pct: form.widget_fill_pct ? Number(form.widget_fill_pct.value) : 72,
      widget_width: form.widget_width ? Number(form.widget_width.value) : 360,
      widget_height: form.widget_height ? Number(form.widget_height.value) : 220,
      widget_modules_json: JSON.stringify({
        headline: !!(form.widget_mod_headline && form.widget_mod_headline.checked),
        layers: !!(form.widget_mod_layers && form.widget_mod_layers.checked),
        metrics: !!(form.widget_mod_metrics && form.widget_mod_metrics.checked),
        quality: !!(form.widget_mod_quality && form.widget_mod_quality.checked),
        streak: !!(form.widget_mod_streak && form.widget_mod_streak.checked),
        recent: !!(form.widget_mod_recent && form.widget_mod_recent.checked),
        quiet: !!(form.widget_mod_quiet && form.widget_mod_quiet.checked),
        speed: !!(form.widget_mod_speed && form.widget_mod_speed.checked),
      }),
      connections_enabled: form.connections_enabled
        ? form.connections_enabled.checked
        : true,
      connections_resolve_dns: !!(form.connections_resolve_dns && form.connections_resolve_dns.checked),
      usage_monitoring: form.usage_monitoring
        ? form.usage_monitoring.checked
        : false,
      network_control_enabled: form.network_control_enabled
        ? form.network_control_enabled.checked
        : false,
      lan_devices_enabled: form.lan_devices_enabled
        ? form.lan_devices_enabled.checked
        : true,
      lan_new_device_toast: !!(form.lan_new_device_toast && form.lan_new_device_toast.checked),
      snmp_enabled: !!(form.snmp_enabled && form.snmp_enabled.checked),
      snmp_community: form.snmp_community ? form.snmp_community.value.trim() : "public",
      snmp_targets: form.snmp_targets ? form.snmp_targets.value.trim() : "",
      sniffer_enabled: !!(form.sniffer_enabled && form.sniffer_enabled.checked),
      sniffer_always_on: !!(form.sniffer_always_on && form.sniffer_always_on.checked),
      lan_active_discovery: !!(form.lan_active_discovery && form.lan_active_discovery.checked),
      lan_discovery_interval_min: form.lan_discovery_interval_min
        ? Number(form.lan_discovery_interval_min.value)
        : 15,
      router_poll_enabled: !!(form.router_poll_enabled && form.router_poll_enabled.checked),
      router_writes_enabled: !!(form.router_writes_enabled && form.router_writes_enabled.checked),
      router_targets_json: JSON.stringify(routerTargets.targets),
      router_secrets_json: JSON.stringify(routerTargets.secrets),
      router_vendor: routerTargets.targets[0] ? routerTargets.targets[0].vendor : "asuswrt",
      router_host: routerTargets.targets[0] ? routerTargets.targets[0].host : "",
      router_https: !!(routerTargets.targets[0] && routerTargets.targets[0].https),
      router_user: routerTargets.targets[0] ? routerTargets.targets[0].user : "admin",
      router_password: (routerTargets.targets[0] && routerTargets.secrets[routerTargets.targets[0].id]
        ? routerTargets.secrets[routerTargets.targets[0].id].password
        : "") || "",
      router_interval_s: form.router_interval_s ? Number(form.router_interval_s.value) : 30,
      router_port: routerTargets.targets[0] ? routerTargets.targets[0].port : "",
      notify_webhooks_json: form.notify_webhooks_json
        ? form.notify_webhooks_json.value.trim() || "[]"
        : "[]",
      notify_quiet_hours_json: form.notify_quiet_hours_json
        ? form.notify_quiet_hours_json.value.trim() || "{}"
        : "{}",
      router_webhook_url: form.router_webhook_url ? form.router_webhook_url.value.trim() : "",
      router_webhook_template: form.router_webhook_template
        ? form.router_webhook_template.value.trim()
        : "",
      router_webhook_auto_new: !!(form.router_webhook_auto_new && form.router_webhook_auto_new.checked),
      influx_enabled: !!(form.influx_enabled && form.influx_enabled.checked),
      influx_url: form.influx_url ? form.influx_url.value.trim() : "",
      influx_token: form.influx_token ? form.influx_token.value.trim() : "",
      influx_org: form.influx_org ? form.influx_org.value.trim() : "",
      influx_bucket: form.influx_bucket ? form.influx_bucket.value.trim() : "",
      es_enabled: !!(form.es_enabled && form.es_enabled.checked),
      es_url: form.es_url ? form.es_url.value.trim() : "",
      es_api_key: form.es_api_key ? form.es_api_key.value.trim() : "",
      prom_metrics_enabled: !!(form.prom_metrics_enabled && form.prom_metrics_enabled.checked),
      http_api_enabled: !!(form.http_api_enabled && form.http_api_enabled.checked),
      http_api_token: form.http_api_token ? form.http_api_token.value.trim() : "",
      usage_caps_json: usageJson.usage_caps_json,
      usage_alerts_json: usageJson.usage_alerts_json,
      wifi_alerts_json: wifiAlerts,
      wan_targets: form.wan_targets.value.trim(),
      dns_resolver: form.dns_resolver.value.trim(),
      http_url: form.http_url.value.trim(),
      speedtest_interval_min: form.speedtest_interval_min ? Number(form.speedtest_interval_min.value) : 0,
      auto_traceroute_on_outage: !!(form.auto_traceroute_on_outage && form.auto_traceroute_on_outage.checked),
      traceroute_interval_min: form.traceroute_interval_min ? Number(form.traceroute_interval_min.value) : 0,
      traceroute_target: form.traceroute_target ? form.traceroute_target.value.trim() : "1.1.1.1",
      traceroute_retention_days: form.traceroute_retention_days ? Number(form.traceroute_retention_days.value) : 14,
      ui_mode: form.ui_mode ? form.ui_mode.value : "advanced",
      ui_theme: form.ui_theme ? form.ui_theme.value : "dark",
      heartbeat_url: form.heartbeat_url ? form.heartbeat_url.value.trim() : "",
      heartbeat_interval_min: form.heartbeat_interval_min ? Number(form.heartbeat_interval_min.value) : 0,
      heartbeat_token: form.heartbeat_token ? form.heartbeat_token.value.trim() : "",
      degradation_loss_pct: form.degradation_loss_pct ? Number(form.degradation_loss_pct.value) : 0,
      degradation_latency_ms: form.degradation_latency_ms ? Number(form.degradation_latency_ms.value) : 0,
      degradation_jitter_ms: form.degradation_jitter_ms ? Number(form.degradation_jitter_ms.value) : 0,
      monitors_json: form.monitors_json ? form.monitors_json.value.trim() || "[]" : "[]",
      telegram_bot_token: form.telegram_bot_token ? form.telegram_bot_token.value.trim() : "",
      telegram_chat_id: form.telegram_chat_id ? form.telegram_chat_id.value.trim() : "",
      ntfy_host: form.ntfy_host ? form.ntfy_host.value.trim() : "",
      ntfy_topic: form.ntfy_topic ? form.ntfy_topic.value.trim() : "",
      email_smtp_host: form.email_smtp_host ? form.email_smtp_host.value.trim() : "",
      email_smtp_port: form.email_smtp_port ? String(form.email_smtp_port.value).trim() : "587",
      email_smtp_user: form.email_smtp_user ? form.email_smtp_user.value.trim() : "",
      email_smtp_pass: form.email_smtp_pass ? form.email_smtp_pass.value.trim() : "",
      email_from: form.email_from ? form.email_from.value.trim() : "",
      email_to: form.email_to ? form.email_to.value.trim() : "",
    };
    try {
      const saved = await api("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await api("/api/monitor/pause", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused: !!form.paused.checked }),
      });
      if (form.autostart) form.autostart.checked = !!saved.autostart;
      applyUiMode(saved.ui_mode || body.ui_mode || "advanced");
      applyUiTheme(saved.ui_theme || body.ui_theme || "dark");
      const toolbarResolve = $("#connResolveDns");
      if (toolbarResolve) toolbarResolve.checked = !!saved.connections_resolve_dns;
      const hint = $("#autostartHint");
      if (body.autostart && !saved.autostart) {
        $("#settingsMsg").textContent = "Saved, but Start with Windows failed. Try the Setup installer";
        if (hint) {
          hint.textContent =
            "Could not register at sign-in. Run the Setup installer (portable Temp unpacks break after reboot).";
        }
      } else if (saved.autostart && saved.autostart_path) {
        $("#settingsMsg").textContent = "Saved";
        if (hint) {
          hint.textContent = `Starts at sign-in from: ${saved.autostart_path}`;
        }
      } else {
        $("#settingsMsg").textContent = "Saved";
      }
      setTimeout(() => { $("#settingsMsg").textContent = ""; }, 4000);
      refreshStatus();
    } catch (err) {
      $("#settingsMsg").textContent = "Save failed";
    }
  });
}

function defaultHistoryRange() {
  const form = $("#historyFilters");
  const now = Date.now() / 1000;
  form.from.value = toLocalInputValue(now - 7 * 86400);
  form.to.value = toLocalInputValue(now);
}

function defaultSystemLogsRange() {
  const form = $("#systemLogsFilters");
  if (!form) return;
  const now = Date.now() / 1000;
  form.from.value = toLocalInputValue(now - 7 * 86400);
  form.to.value = toLocalInputValue(now);
}

function applyUiMode(mode) {
  const normalized = mode === "simple" ? "simple" : "advanced";
  document.documentElement.dataset.uiMode = normalized;
  try {
    localStorage.setItem("idt-ui-mode", normalized);
  } catch (_) { /* ignore */ }
  $$("#uiModeToggle .mode-btn").forEach((btn) => {
    const active = btn.getAttribute("data-ui-mode") === normalized;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
  const sel = $("#settingsUiMode");
  if (sel) sel.value = normalized;
  if (normalized === "simple") {
    const activeTab = $(".tab.active");
    if (activeTab && activeTab.getAttribute("data-advanced-only") === "true") {
      activateTab("overview");
    }
    if (typeof connView === "string" && connView !== "devices") {
      setConnView("devices");
    }
  }
}

const UI_THEMES = [
  {
    id: "dark",
    name: "Slate Dark",
    desc: "Default dark monitoring console",
    swatches: ["#0c1218", "#18232e", "#78add8"],
    previewBg: "#0c1218",
    previewCard: "#18232e",
    previewAccent: "#78add8",
  },
  {
    id: "light",
    name: "Daylight",
    desc: "Crisp high-contrast light surface",
    swatches: ["#f6f8fa", "#ffffff", "#1864ab"],
    previewBg: "#f6f8fa",
    previewCard: "#ffffff",
    previewAccent: "#1864ab",
  },
  {
    id: "liquid-glass",
    name: "Liquid Glass",
    desc: "Refracting dark frosted glass controls",
    swatches: ["#08111d", "#1e3452", "#38bdf8"],
    previewBg: "linear-gradient(135deg, #0b1e36 0%, #162044 100%)",
    previewCard: "rgba(30, 52, 82, 0.78)",
    previewAccent: "#38bdf8",
  },
  {
    id: "liquid-glass-light",
    name: "Liquid Glass Light",
    desc: "Translucent daylight glass lenses",
    swatches: ["#e9f2fc", "#ffffff", "#0369a1"],
    previewBg: "linear-gradient(135deg, #dceafb 0%, #eef2ff 100%)",
    previewCard: "rgba(255, 255, 255, 0.86)",
    previewAccent: "#0369a1",
  },
  {
    id: "rune-dark",
    name: "Rune Dark",
    desc: "Obsidian studio with molten amber accent",
    swatches: ["#0b0c0e", "#171a20", "#f59e0b"],
    previewBg: "#0b0c0e",
    previewCard: "#171a20",
    previewAccent: "#f59e0b",
  },
  {
    id: "rune-light",
    name: "Rune Light",
    desc: "Warm alabaster studio with copper accent",
    swatches: ["#f6f5f0", "#ffffff", "#b45309"],
    previewBg: "#f6f5f0",
    previewCard: "#ffffff",
    previewAccent: "#b45309",
  },
];

const UI_THEME_IDS = new Set(UI_THEMES.map((t) => t.id));

function normalizeUiTheme(theme) {
  const s = String(theme || "").trim().toLowerCase();
  if (UI_THEME_IDS.has(s)) return s;
  if (s === "system") {
    const prefersLight =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: light)").matches;
    return prefersLight ? "light" : "dark";
  }
  return "dark";
}

function getThemeDef(id) {
  return UI_THEMES.find((t) => t.id === id) || UI_THEMES[0];
}

function renderSwatchDotsHtml(swatches) {
  return swatches
    .map((c) => `<span class="theme-swatch-dot" style="background:${c}"></span>`)
    .join("");
}

function applyUiTheme(theme) {
  const normalized = normalizeUiTheme(theme);
  const def = getThemeDef(normalized);
  document.documentElement.dataset.theme = normalized;
  try {
    localStorage.setItem("idt-ui-theme", normalized);
  } catch (_) { /* ignore */ }
  const label = $("#uiThemeLabel");
  if (label) label.textContent = def.name;
  const swatch = $("#uiThemeSwatch");
  if (swatch) swatch.innerHTML = renderSwatchDotsHtml(def.swatches);
  const btn = $("#uiThemeToggle");
  if (btn) btn.setAttribute("aria-label", `Color theme: ${def.name}`);
  const sel = $("#settingsUiTheme");
  if (sel) sel.value = normalized;
  $$("#uiThemeMenu .theme-option").forEach((opt) => {
    const active = opt.getAttribute("data-theme-id") === normalized;
    opt.setAttribute("aria-selected", active ? "true" : "false");
  });
  $$("#settingsThemeGallery .theme-card").forEach((card) => {
    const active = card.getAttribute("data-theme-id") === normalized;
    card.setAttribute("aria-checked", active ? "true" : "false");
  });
  if (typeof Chart !== "undefined") {
    applyChartDefaults();
    const tickColor = cssVar("--text", "#edf3f8");
    const gridColor = cssVar("--border", "#2c3a4a");
    for (const c of [traceChartInst, sparkChart, latencyChart, hourChart, dowChart, speedTrendChart]) {
      if (!c) continue;
      if (c.options?.plugins?.legend?.labels) c.options.plugins.legend.labels.color = tickColor;
      if (c.options?.scales?.x) {
        if (c.options.scales.x.ticks) c.options.scales.x.ticks.color = tickColor;
        if (c.options.scales.x.grid) c.options.scales.x.grid.color = gridColor;
      }
      if (c.options?.scales?.y) {
        if (c.options.scales.y.ticks) c.options.scales.y.ticks.color = tickColor;
        if (c.options.scales.y.grid) c.options.scales.y.grid.color = gridColor;
        if (c.options.scales.y.title) c.options.scales.y.title.color = tickColor;
      }
      try { c.update("none"); } catch (_) { /* ignore */ }
    }
  }
}

function selectAndPersistTheme(themeId) {
  const normalized = normalizeUiTheme(themeId);
  applyUiTheme(normalized);
  api("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ui_theme: normalized }),
  }).catch(() => {});
}

function setSettingsCategory(cat) {
  const target = cat || "general";
  $$("#settingsNav .settings-nav-btn").forEach((btn) => {
    const active = btn.getAttribute("data-settings-cat") === target;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  $$("#settingsForm fieldset[data-settings-cat]").forEach((fs) => {
    fs.classList.toggle("settings-cat-active", fs.getAttribute("data-settings-cat") === target);
  });
}

function setupDisplayControls() {
  try {
    const cachedMode = localStorage.getItem("idt-ui-mode");
    const cachedTheme = localStorage.getItem("idt-ui-theme");
    if (cachedMode) applyUiMode(cachedMode);
    if (cachedTheme) applyUiTheme(cachedTheme);
  } catch (_) { /* ignore */ }

  $$("#uiModeToggle .mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.getAttribute("data-ui-mode") || "advanced";
      applyUiMode(mode);
      api("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ui_mode: mode }),
      }).catch(() => {});
    });
  });

  const themeBtn = $("#uiThemeToggle");
  const themeMenu = $("#uiThemeMenu");
  const themeGallery = $("#settingsThemeGallery");

  if (themeMenu) {
    themeMenu.innerHTML = UI_THEMES.map(
      (t) => `<button type="button" class="theme-option" role="option" data-theme-id="${t.id}" aria-selected="false">
        <span class="theme-option-info">
          <span class="theme-option-name">${escapeHtml(t.name)}</span>
          <span class="theme-option-desc">${escapeHtml(t.desc)}</span>
        </span>
        <span class="theme-swatch-dots" aria-hidden="true">${renderSwatchDotsHtml(t.swatches)}</span>
      </button>`
    ).join("");
  }

  if (themeGallery) {
    themeGallery.innerHTML = UI_THEMES.map(
      (t) => `<button type="button" class="theme-card" role="radio" data-theme-id="${t.id}" aria-checked="false">
        <span class="theme-card-preview" style="background:${t.previewBg}" aria-hidden="true">
          <span class="theme-card-bars">
            <span class="theme-card-bar" style="background:${t.swatches[2]}"></span>
            <span class="theme-card-bar short" style="background:${t.previewCard}"></span>
          </span>
          <span class="theme-card-pill" style="background:${t.previewAccent}"></span>
        </span>
        <span class="theme-card-title">${escapeHtml(t.name)}</span>
        <span class="theme-card-sub">${escapeHtml(t.desc)}</span>
      </button>`
    ).join("");
    themeGallery.querySelectorAll(".theme-card").forEach((card) => {
      card.addEventListener("click", () => {
        selectAndPersistTheme(card.getAttribute("data-theme-id"));
      });
    });
  }

  const closeThemeMenu = (returnFocus = false) => {
    if (!themeMenu || themeMenu.hidden) return;
    themeMenu.hidden = true;
    if (themeBtn) {
      themeBtn.setAttribute("aria-expanded", "false");
      if (returnFocus) themeBtn.focus();
    }
  };

  if (themeBtn && themeMenu) {
    const openThemeMenu = () => {
      themeMenu.hidden = false;
      themeBtn.setAttribute("aria-expanded", "true");
      const current =
        themeMenu.querySelector('.theme-option[aria-selected="true"]') ||
        themeMenu.querySelector(".theme-option");
      if (current) current.focus();
    };
    themeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (themeMenu.hidden) openThemeMenu();
      else closeThemeMenu(false);
    });
    themeMenu.addEventListener("click", (e) => {
      const opt = e.target.closest(".theme-option");
      if (!opt) return;
      selectAndPersistTheme(opt.getAttribute("data-theme-id"));
      closeThemeMenu(true);
    });
    themeMenu.addEventListener("keydown", (e) => {
      const opts = Array.from(themeMenu.querySelectorAll(".theme-option"));
      const idx = opts.indexOf(document.activeElement);
      if (e.key === "Escape") {
        e.preventDefault();
        closeThemeMenu(true);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        opts[(idx + 1) % opts.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        opts[(idx - 1 + opts.length) % opts.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        opts[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        opts[opts.length - 1]?.focus();
      }
    });
    document.addEventListener("click", (e) => {
      if (!themeMenu.hidden && !e.target.closest("#uiThemePicker")) {
        closeThemeMenu(false);
      }
    });
  }

  // Sync rendered picker + gallery to active theme
  applyUiTheme(document.documentElement.dataset.theme || "dark");

  $$("#settingsNav .settings-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setSettingsCategory(btn.getAttribute("data-settings-cat") || "general");
    });
  });

  const histExportBtn = $("#historyExportReportBtn");
  if (histExportBtn) {
    histExportBtn.addEventListener("click", async () => {
      const form = $("#historyFilters");
      const meta = $("#historyMeta");
      const fd = form ? new FormData(form) : null;
      const from = fd ? localInputToTs(fd.get("from")) : null;
      const to = fd ? localInputToTs(fd.get("to")) : null;
      histExportBtn.disabled = true;
      histExportBtn.setAttribute("aria-busy", "true");
      if (meta) meta.textContent = "Generating ISP Evidence Report...";
      try {
        const res = await api("/api/export/report", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from, to }),
        });
        if (meta) meta.textContent = res.path ? "ISP Evidence Report opened" : "Report ready";
      } catch (_) {
        if (meta) meta.textContent = "ISP Evidence Report failed";
      } finally {
        histExportBtn.disabled = false;
        histExportBtn.removeAttribute("aria-busy");
      }
    });
  }

  const runTraceNow = async () => {
    const btn = $("#traceRunNowBtn");
    const meta = $("#traceMeta");
    const targetInput = $("#traceTargetInput");
    if (btn) {
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
    }
    if (meta) meta.textContent = "Running traceroute...";
    try {
      const res = await api("/api/traceroute/run-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: targetInput ? targetInput.value.trim() : "" }),
      });
      if (meta) meta.textContent = res && res.ok ? `Captured ${(res.hops || []).length} hops` : (res && res.error ? res.error : "Traceroute failed");
      await refreshTraceroutePanel();
    } catch (_) {
      if (meta) meta.textContent = "Traceroute failed";
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
      }
    }
  };
  const traceRunBtn = $("#traceRunNowBtn");
  if (traceRunBtn) traceRunBtn.addEventListener("click", runTraceNow);
  const traceEmptyBtn = $("#traceEmptyRunBtn");
  if (traceEmptyBtn) traceEmptyBtn.addEventListener("click", runTraceNow);
  const traceRefreshBtn = $("#traceRefreshBtn");
  if (traceRefreshBtn) traceRefreshBtn.addEventListener("click", () => refreshTraceroutePanel());
  const traceRangeSel = $("#traceRangeSelect");
  if (traceRangeSel) traceRangeSel.addEventListener("change", () => refreshTraceroutePanel());

  const hbBtn = $("#heartbeatTestBtn");
  if (hbBtn) {
    hbBtn.addEventListener("click", async () => {
      const form = $("#settingsForm");
      const msg = $("#heartbeatTestMsg");
      hbBtn.disabled = true;
      hbBtn.setAttribute("aria-busy", "true");
      if (msg) msg.textContent = "Sending heartbeat...";
      try {
        const hbBody = {
          url: form && form.heartbeat_url ? form.heartbeat_url.value.trim() : "",
        };
        const typedToken = form && form.heartbeat_token ? form.heartbeat_token.value.trim() : "";
        if (typedToken) hbBody.token = typedToken;
        const res = await api("/api/heartbeat/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(hbBody),
        });
        if (msg) {
          msg.textContent = res && res.ok
            ? `Delivered (HTTP ${res.status || 200})`
            : `Failed: ${(res && res.error) || "check URL"}`;
        }
      } catch (_) {
        if (msg) msg.textContent = "Heartbeat test failed";
      } finally {
        hbBtn.disabled = false;
        hbBtn.removeAttribute("aria-busy");
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  setupTabs();
  setupForms();
  setupDisplayControls();
  setupConnectionsPanel();
  setupTipDismiss();
  setupTooltips();
  setupChartResize();
  defaultHistoryRange();
  defaultSystemLogsRange();
  document.addEventListener("click", (ev) => {
    const triggerEl = ev.target && ev.target.closest && ev.target.closest("[data-trigger-click]");
    if (triggerEl && document.body.contains(triggerEl)) {
      const targetId = triggerEl.getAttribute("data-trigger-click");
      const targetBtn = targetId ? document.getElementById(targetId) : null;
      if (targetBtn) targetBtn.click();
      return;
    }
    const el = ev.target && ev.target.closest && ev.target.closest("[data-goto-tab]");
    if (!el || !document.body.contains(el)) return;
    const tab = el.getAttribute("data-goto-tab");
    const settingsCat = el.getAttribute("data-settings-goto");
    if (tab) activateTab(tab, { focusPanel: true });
    if (tab === "settings" && settingsCat) setSettingsCategory(settingsCat);
  });
  if (window.idt && typeof window.idt.onStatusUpdate === "function") {
    window.idt.onStatusUpdate((s) => paintStatus(s));
  }
  if (window.idt && typeof window.idt.onLayout === "function") {
    window.idt.onLayout(() => scheduleChartsResize());
  }
  try {
    await loadSettings();
  } catch (_) { /* ignore */ }
  await refreshStatus();
  await refreshSummary();
  await refreshHistory();
  // Event-driven status is primary; ~1s fallback keeps streak/latency feeling live.
  setInterval(refreshStatus, 1000);
  setInterval(refreshSummary, 8000);
});

/* --- Tooltips (Emil skip-delay after first open) --- */

const tipController = {
  el: null,
  anchor: null,
  openTimer: null,
  skipDelay: false,
  delayMs: 380,
  skipResetMs: 360,
  skipResetTimer: null,
};

function ensureTipEl() {
  if (tipController.el) return tipController.el;
  const el = document.createElement("div");
  el.className = "ui-tooltip";
  el.setAttribute("role", "tooltip");
  el.id = "uiTooltip";
  el.hidden = true;
  document.body.appendChild(el);
  tipController.el = el;
  return el;
}

function tipPayload(anchor) {
  if (!anchor) return null;
  if (anchor.dataset.tipText) {
    return { name: null, meaning: anchor.dataset.tipText };
  }
  const key = anchor.dataset.tip;
  if (key && LAYER_TIPS[key]) return LAYER_TIPS[key];
  return null;
}

function positionTip(anchor) {
  const tip = ensureTipEl();
  const r = anchor.getBoundingClientRect();
  tip.style.visibility = "hidden";
  tip.classList.add("is-open");
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  let left = r.left + r.width / 2 - tw / 2;
  let top = r.top - th - 8;
  if (top < 8) top = r.bottom + 8;
  left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
  tip.style.visibility = "";
}

function applyTipInstant(on) {
  const tip = ensureTipEl();
  if (on) tip.setAttribute("data-instant", "");
  else tip.removeAttribute("data-instant");
}

function showTip(anchor) {
  const payload = tipPayload(anchor);
  if (!payload) return;
  const tip = ensureTipEl();
  applyTipInstant(!!tipController.skipDelay);
  tip.hidden = false;
  tip.innerHTML = payload.name
    ? `<span class="tip-name">${escapeHtml(payload.name)}</span><span class="tip-body">${escapeHtml(payload.meaning)}</span>`
    : `<span class="tip-body">${escapeHtml(payload.meaning)}</span>`;
  tipController.anchor = anchor;
  anchor.setAttribute("aria-describedby", tip.id);
  positionTip(anchor);
  tip.classList.add("is-open");
  tipController.skipDelay = true;
  if (tipController.skipResetTimer) {
    clearTimeout(tipController.skipResetTimer);
    tipController.skipResetTimer = null;
  }
}

function hideTip() {
  if (tipController.openTimer) {
    clearTimeout(tipController.openTimer);
    tipController.openTimer = null;
  }
  const tip = tipController.el;
  if (tip) {
    tip.classList.remove("is-open");
    tip.hidden = true;
  }
  if (tipController.anchor) {
    tipController.anchor.removeAttribute("aria-describedby");
    tipController.anchor = null;
  }
  if (tipController.skipResetTimer) clearTimeout(tipController.skipResetTimer);
  tipController.skipResetTimer = setTimeout(() => {
    tipController.skipDelay = false;
    applyTipInstant(false);
    tipController.skipResetTimer = null;
  }, tipController.skipResetMs || 360);
}

function scheduleTip(anchor) {
  if (tipController.openTimer) clearTimeout(tipController.openTimer);
  if (tipController.skipResetTimer) {
    clearTimeout(tipController.skipResetTimer);
    tipController.skipResetTimer = null;
  }
  const delay = tipController.skipDelay ? 0 : tipController.delayMs;
  tipController.openTimer = setTimeout(() => showTip(anchor), delay);
}

function bindTooltips(root = document) {
  root.querySelectorAll(".has-tip").forEach((el) => {
    if (el.dataset.tipBound) return;
    el.dataset.tipBound = "1";
    el.addEventListener("pointerenter", () => scheduleTip(el));
    el.addEventListener("pointerleave", () => hideTip());
    el.addEventListener("focus", () => scheduleTip(el));
    el.addEventListener("blur", () => hideTip());
  });
}

function setupTooltips() {
  bindTooltips(document);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideTip();
  });
  window.addEventListener("scroll", () => hideTip(), true);
}

function setupTipDismiss() {
  const tip = $("#firstRunTip");
  const btn = $("#dismissTip");
  if (!tip) return;
  try {
    if (localStorage.getItem("idt-tip-dismissed") === "1") {
      tip.hidden = true;
      tip.classList.add("is-dismissed");
    }
  } catch (_) { /* ignore */ }
  if (btn) {
    btn.addEventListener("click", () => {
      tip.hidden = true;
      tip.classList.add("is-dismissed");
      try {
        localStorage.setItem("idt-tip-dismissed", "1");
      } catch (_) { /* ignore */ }
    });
  }
}
