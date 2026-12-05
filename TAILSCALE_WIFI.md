# Swarm Faces — Wi-Fi & Tailscale Funnel Remote Connectivity Guide

Connect your **Heltec V4.3 Tri-Radio Super-Conductor** or **Pocket Super-Satellite** to the Mac Companion Daemon over local Wi-Fi or from anywhere on Earth via **Tailscale Funnel**, without hardcoding credentials in firmware.

## Why Not Run `tailscaled` Directly on ESP32?

The official Tailscale daemon (`tailscaled`) is written in Go and requires tens of megabytes of RAM plus a full OS network stack (`tun`/`netstack`), far exceeding the ESP32-S3's SRAM (~512 KB internal + PSRAM) and FreeRTOS lwIP stack.

Instead, Swarm Faces uses two clean, zero-maintenance architectures where your **Mac** handles Tailscale encryption and the ESP32 uses native lightweight HTTPS/HTTP (`WiFiClientSecure` / `HTTPClient`) + 915 MHz LoRa:

---

## Option 1: Home / Office LAN Wi-Fi (`ALLOW_LAN=1`)

Best for zero internet exposure on the same Wi-Fi network as your Mac.

1. Find your Mac's LAN IP:
   ```bash
   ipconfig getifaddr en0
   ```
2. Start the companion daemon listening on all interfaces (`0.0.0.0`):
   ```bash
   ALLOW_LAN=1 npm --prefix companion start
   ```
3. Configure your Heltec V4.3 over USB (stored in NVS — see below) with `url: "http://<MAC_LAN_IP>:4242"` and empty `token: ""` (or set `SWARM_AUTH_TOKEN` for defense-in-depth).

---

## Option 2: Anywhere-on-Earth via Tailscale Funnel (HTTPS + Bearer Auth)

Best for carrying your Pocket Super-Satellite to a coffee shop, office, or hotel Wi-Fi and staying live-synced with your Mac at home!

1. Generate a strong bearer token:
   ```bash
   export SWARM_AUTH_TOKEN="$(openssl rand -hex 24)"
   echo "$SWARM_AUTH_TOKEN"
   ```
2. Start the companion daemon on localhost with Bearer auth enabled on `/api/remote/*`:
   ```bash
   SWARM_AUTH_TOKEN="$SWARM_AUTH_TOKEN" npm --prefix companion start
   ```
3. Expose port `4242` over automatic TLS via Tailscale Funnel:
   ```bash
   tailscale funnel 4242
   ```
   Tailscale prints your public HTTPS endpoint, e.g. `https://<your-mac>.<your-tailnet>.ts.net`.
   - Every `/api/remote/*` request is verified with constant-time `crypto.timingSafeEqual` against `Authorization: Bearer <SWARM_AUTH_TOKEN>` (returning `401 Unauthorized` without it).
   - `GET /api/health` stays unauthenticated for uptime checks.

---

## Provisioning Wi-Fi Credentials into ESP32-S3 NVS (Zero Hardcoded Secrets)

Never commit Wi-Fi passwords or auth tokens to firmware source code. Provision them once over USB Serial using the `v2` `wifi_config` JSON-Line command (stored persistently in ESP32-S3 NVS `Preferences`):

```bash
# Replace /dev/cu.usbmodemXXXX with your Heltec V4.3 USB serial port
printf '%s\n' '{"type":"wifi_config","ssid":"YourWiFi","pass":"YourPassword","url":"https://your-mac.your-tailnet.ts.net","token":"YOUR_SWARM_AUTH_TOKEN"}' > /dev/cu.usbmodemXXXX
```

To clear saved Wi-Fi credentials on the board, send empty strings:
```bash
printf '%s\n' '{"type":"wifi_config","ssid":"","pass":"","url":"","token":""}' > /dev/cu.usbmodemXXXX
```

---

## Remote Bridge API Reference

| Endpoint | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Health check (`boardCount`, `virtualCount`, `superCount`) |
| `GET /api/super` | Local HUD | List discovered Heltec V4.3 Super-Nodes (`rssi`, `snr`, `battPct`, `battMv`, `online`) |
| `GET /api/remote/sync` | `Bearer` (when `SWARM_AUTH_TOKEN` set) | Compact `{ tick, sessions: [...] }` snapshot for remote Wi-Fi / Tailscale ESP32 nodes |
| `POST /api/remote/event` | `Bearer` (when `SWARM_AUTH_TOKEN` set) | Ingest `super_seen`, `remote_action` (`ack`/`ping`/`promote`/`sleep`), `board_seen`, or `button` JSON from remote nodes |
