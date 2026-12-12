# External Heartbeat Receiver (Cloudflare Worker Example)

Because Internet Downtime Tracker runs on your local machine, it cannot send notifications when your entire internet connection or power goes down. The optional **External Heartbeat** setting turns the app into a dead-man's switch: it periodically sends an HTTPS `POST` check-in to an external URL you control. When check-ins stop arriving for longer than your threshold, the external receiver fires an alert.

## Request Contract

- **Method:** `POST`
- **Headers:**
  - `Content-Type: application/json`
  - `Authorization: Bearer <heartbeat_token>` (included only when a token is configured in Settings)
- **Body (JSON):**
  ```json
  {
    "app": "internet-downtime-tracker",
    "host": "DESKTOP-HOME",
    "timestamp": "2026-12-12T05:30:00.000Z",
    "ts_sec": 1797053400,
    "status": "online",
    "lan_ok": true,
    "wan_ok": true,
    "dns_ok": true,
    "http_ok": true,
    "latency_ms": 12.4
  }
  ```
- **Expected response:** Any `2xx` HTTP status code.

## Sample Cloudflare Worker

### `wrangler.toml`

```toml
name = "idt-heartbeat-receiver"
main = "src/index.js"
compatibility_date = "2026-01-01"

[[kv_namespaces]]
binding = "HEARTBEAT_KV"
id = "<your-kv-namespace-id>"

[triggers]
crons = ["*/5 * * * *"]

[vars]
MAX_SILENCE_MIN = "15"
```

Set secrets via `wrangler secret put`:
- `HEARTBEAT_TOKEN`: must match the token configured in Settings
- `ALERT_WEBHOOK_URL`: Discord, Slack, ntfy, or generic webhook URL to notify when the host goes silent

### `src/index.js`

```js
export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    if (!env.HEARTBEAT_TOKEN) {
      return new Response("Server misconfigured: HEARTBEAT_TOKEN not set", { status: 500 });
    }
    const auth = request.headers.get("Authorization") || "";
    if (auth !== `Bearer ${env.HEARTBEAT_TOKEN}`) {
      return new Response("Unauthorized", { status: 401 });
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response("Bad JSON", { status: 400 });
    }
    const now = Date.now();
    const prevRaw = await env.HEARTBEAT_KV.get("last_checkin");
    const prev = prevRaw ? JSON.parse(prevRaw) : null;

    await env.HEARTBEAT_KV.put(
      "last_checkin",
      JSON.stringify({
        at: now,
        host: String(body.host || "unknown").slice(0, 128),
        status: String(body.status || "unknown"),
        alerted: false,
      })
    );

    // Optional recovery alert if we had previously alerted on silence
    if (prev && prev.alerted && env.ALERT_WEBHOOK_URL) {
      await fetch(env.ALERT_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: `Heartbeat recovered from ${body.host || "host"} (status: ${body.status || "online"}).`,
        }),
      });
    }

    return Response.json({ ok: true, received_at: now });
  },

  async scheduled(_event, env) {
    const raw = await env.HEARTBEAT_KV.get("last_checkin");
    if (!raw) return;
    const rec = JSON.parse(raw);
    const maxSilenceMs = Math.max(5, Number(env.MAX_SILENCE_MIN || 15)) * 60_000;
    const silenceMs = Date.now() - Number(rec.at || 0);

    if (silenceMs > maxSilenceMs && !rec.alerted) {
      if (env.ALERT_WEBHOOK_URL) {
        const mins = Math.round(silenceMs / 60_000);
        await fetch(env.ALERT_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: `No heartbeat from ${rec.host} for ${mins} minutes (possible total local outage or power loss).`,
          }),
        });
      }
      await env.HEARTBEAT_KV.put("last_checkin", JSON.stringify({ ...rec, alerted: true }));
    }
  },
};
```

## App Configuration

1. Deploy the Worker and copy its HTTPS URL (for example, `https://idt-heartbeat-receiver.<subdomain>.workers.dev/`).
2. Open **Settings -> Notifications & Heartbeat** in Internet Downtime Tracker.
3. Paste the URL into **External heartbeat URL**, set the **Heartbeat interval (min)** (for example, `5`), and optionally set the matching **Heartbeat token**.
4. Click **Send test heartbeat** to verify a `200 OK` check-in.
