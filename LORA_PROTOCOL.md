# 32Swarm Tri-Radio Super-Node Wire Contract (`v2` — LoRa 915 MHz + Wi-Fi/Tailscale + ESP-NOW)

Extends `PROTOCOL.md` (`v1` C3 ESP-NOW packets remain 100% backward-compatible!).

## 1. New USB Serial / Wi-Fi JSON-Lines (Daemon ↔ Super-Conductor)

### Daemon → Super-Conductor
All `v1` commands (`conductor_hello`, `set_board`, `broadcast_mood`) work identically, PLUS:
```json
{"type":"session_sync","sid":"demo-ses-5","slot":0,"mood":"coding","label":"overflow-agent","subtext":"Write","hook":"PreToolUse"}
{"type":"session_remove","sid":"demo-ses-5"}
{"type":"super_identify","mac":"90:70:69:83:77:A8"}
{"type":"wifi_config","ssid":"MyWiFi","pass":"secret","url":"http://192.168.1.50:4242","token":""}
{"type":"question_ask","mac":"FF:FF:FF:FF:FF:FF","qid":7,"prompt":"Deploy v2.4?","options":"Ship|Dry|Skip","timeoutMs":60000,"superOnly":false}
{"type":"question_clear","qid":7}
```
* `slot`: `1..4` if on a physical C3 board, `0` if Virtual Overflow session.
* `sid`: session ID string (trimmed to last 12 chars if longer, max 15 chars on wire).
* `wifi_config`: saved to ESP32-S3 NVS (`Preferences`) so Wi-Fi credentials are NEVER hardcoded in firmware!

### Super-Conductor → Daemon
All `v1` events (`board_seen`, `button`) work identically, PLUS:
```json
{"type":"super_seen","mac":"90:70:69:83:77:A8","role":"super_satellite","rssi":-42,"snr":10.5,"battPct":88,"battMv":4060,"sessions":4,"uptime":12345}
{"type":"remote_action","mac":"90:70:69:83:77:A8","sid":"demo-ses-3","action":"ack","rssi":-42,"snr":10.5}
{"type":"question_answer","mac":"90:70:69:83:77:A8","qid":7,"index":0,"option":"Ship","cancelled":false,"via":"lora","rssi":-42,"snr":10.5}
```
* `action` values: `"ack"` | `"ping"` | `"promote"` | `"sleep"`

## 2. 915 MHz LoRa Binary Packet (`LoraSwarmPacket`, packed, 68 bytes)
* **RF Config (US ISM 915 MHz, Heltec V4.3 SX1262 + KCT8103L FEM):**
  * Frequency: `915.0 MHz`, BW: `125.0 kHz`, SF: `8` (fast ~120 ms airtime + multi-mile range!), CR: `4/5`, Sync Word: `0x34` (or private `0x2A` — use private `0x2A` so we never collide with public Meshtastic/LoRaWAN traffic!), Preamble: `8`, TX drive power: `14 dBm` (with KCT8103L PA → ~22–24 dBm radiated, crisp and safe!).
* **Packet Layout (`static_assert(sizeof(LoraSwarmPacket) == 68)`):**
```c
struct __attribute__((packed)) LoraSwarmPacket {
  uint8_t  magic[2];     // {'S', 'L'} (Swarm LoRa)
  uint8_t  version;      // 1
  uint8_t  type;         // 1=SESSION_SYNC, 2=SESSION_REMOVE, 3=REMOTE_ACTION, 4=SUPER_HEARTBEAT, 5=SUPER_IDENTIFY, 6=MICRO_MESSAGE, 7=QUESTION_ASK, 8=QUESTION_CLEAR, 9=QUESTION_ANSWER
  uint16_t seq;          // Monotonic sequence number for dedup/ack
  uint8_t  srcMac[6];
  uint8_t  slot;         // 0=virtual, 1..4=physical board slot
  uint8_t  mood;         // SwarmMood (0..6)
  uint8_t  action;       // 0=none, 1=ack, 2=ping, 3=promote, 4=sleep
  uint8_t  battPct;      // 0..100 (255 = USB powered / unknown)
  uint16_t battMv;       // Millivolts (e.g. 4120)
  char     sid[12];      // Null-terminated short session ID (max 11 chars)
  char     label[16];    // Null-terminated repo/agent name (max 15 chars)
  char     subtext[20];  // Null-terminated tool/status (max 19 chars)
  uint16_t crc16;        // CCITT-FALSE CRC-16 over bytes 0..65
};
```

## 3. Wi-Fi & Tailscale Bridge Endpoints (Mac Companion Daemon)
* Bind `HOST` env var (default `127.0.0.1`, or `0.0.0.0` when `ALLOW_LAN=1` for LAN/Tailscale Wi-Fi boards!).
* Optional `SWARM_AUTH_TOKEN` env var: when set, remote `/api/remote/*` endpoints require `Authorization: Bearer <token>` (ideal for `tailscale funnel 4242` from anywhere on Earth!).
* `GET /api/remote/sync` — returns compact JSON array of current sessions (`boards` + `virtualSessions`), `activeQuestion`, `promoteConductor`, queued `commands`, and `tick` for Wi-Fi-connected Super-Conductor or remote ESP32 nodes!
* `GET /api/remote/board` — per-board Wi-Fi fallback sync for `0.42"` ESP32-C3 faces (includes `qid`, `qPrompt`, `qOptions`, `qMs` when an active question targets that board).
* `POST /api/remote/event` — accepts `board_seen`, `super_seen`, `button`, `remote_action`, or `question_answer` JSON from Wi-Fi-connected Super-Conductor / remote ESP32 nodes!
* `GET /api/super` — returns live Super-Conductor & Super-Satellite telemetry (`rssi`, `snr`, `battPct`, `battMv`, `online`).
