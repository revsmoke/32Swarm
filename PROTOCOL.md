# 32Swarm Wire Protocol Contract (`v1`)

Canonical contract shared by the ESP32-C3 unified firmware (`lib/core/` + `src/`) and the Mac Companion Daemon + Web HUD (`companion/`).

## 1. Moods & Gestures
| ID | Mood String | OLED Face Behavior | Onboard LED (`GPIO 8`) |
| :--- | :--- | :--- | :--- |
| `0` | `idle` | Expressive eyes, periodic blink + synced left/right glance via `swarmTick` | Off |
| `1` | `thinking` | Darting eyes + animated 3-dot progress bar | Soft slow blink |
| `2` | `coding` | Focused squinted eyes + animated code sparks along bottom | Off |
| `3` | `needs_input` | Wide alert eyes + bouncing `!` badge | Pulsing alert blink |
| `4` | `done` | Happy curved `^ ^` eyes + twinkling sparkles | Brief celebration flash |
| `5` | `error` | Dizzy `X X` eyes + shake | Rapid warning blink |
| `6` | `sleep` | Closed `- -` eyes + floating `z Z` | Off |

| ID | Gesture String | Local Action on Board | Reported Upstream |
| :--- | :--- | :--- | :--- |
| `1` | `click` | Toggle Face View ↔ Label/Info View | Yes (`showingLabel`) |
| `2` | `double` | Acknowledge alert (`needs_input`/`error` → `idle`, LED off) | Yes (`acked: true`) |
| `3` | `hold` | Toggle `sleep` mode (DND) | Yes (`sleeping`) |

## 2. USB Serial JSON-Lines (`115200` baud, `\n`-delimited)
* Non-JSON debug lines from firmware MUST start with `# ` so the daemon ignores them.
* **Auto-Role Promotion:** Every board boots as a **Satellite**. Receiving a valid `conductor_hello` or `set_board` JSON line over USB Serial immediately promotes that board to **Conductor** (demoting back to Satellite if no USB heartbeat arrives for 10 seconds).

### Daemon → Conductor
```json
{"type":"conductor_hello","tick":42}
{"type":"set_board","mac":"B8:F8:62:38:61:64","slot":2,"mood":"thinking","label":"Claude","subtext":"Writing tests","identify":false}
{"type":"broadcast_mood","mood":"done","label":"Swarm","subtext":"All green!"}
{"type":"question_ask","mac":"FF:FF:FF:FF:FF:FF","qid":7,"prompt":"Deploy v2.4?","options":"Ship|Dry|Skip","timeoutMs":60000}
{"type":"question_clear","qid":7}
```
* `mac` is uppercase colon-separated (`AA:BB:CC:DD:EE:FF`; `FF:FF:FF:FF:FF:FF` for broadcast).
* `identify: true` flashes an inverted `#<slot>` + last-4-MAC screen for 2.5 seconds.
* `question_ask` carries `prompt` (`<= 15` ASCII chars), pipe-packed `options` (`2–4` choices, `<= 19` ASCII chars), `timeoutMs` (`5000..300000`), and optional `"superOnly": true`. While a question is active on a board, **1x Click** cycles options, **Hold** submits, and **2x Click** cancels.

### Conductor → Daemon
```json
{"type":"board_seen","mac":"B8:F8:62:37:52:D0","role":"conductor","slot":1,"mood":"idle","showingLabel":false,"sleeping":false,"rssi":0,"uptime":12345}
{"type":"board_seen","mac":"B8:F8:62:38:61:64","role":"satellite","slot":2,"mood":"thinking","showingLabel":false,"sleeping":false,"rssi":-44,"uptime":12000}
{"type":"button","mac":"B8:F8:62:38:61:64","gesture":"double","showingLabel":false,"sleeping":false,"acked":true}
{"type":"question_answer","mac":"B8:F8:62:38:61:64","qid":7,"index":0,"option":"Ship","cancelled":false,"via":"espnow","rssi":-44}
```

## 3. ESP-NOW Binary Packet (`65` bytes, Wi-Fi STA Channel `1`, `WIFI_POWER_15dBm`)
All messages are transmitted via the broadcast peer `FF:FF:FF:FF:FF:FF` and filtered by `targetMac` (exact match or broadcast `FF:FF:FF:FF:FF:FF`).

```c
// Packed little-endian struct (65 bytes total)
struct __attribute__((packed)) SwarmPacket {
  uint8_t  magic[2];     // {'S', 'F'}
  uint8_t  version;      // 1
  uint8_t  type;         // 1=HELLO, 2=CONDUCTOR_BEACON, 3=STATE_UPDATE, 4=BUTTON_EVENT, 5=QUESTION_ASK, 6=QUESTION_CLEAR, 7=QUESTION_ANSWER
  uint8_t  srcMac[6];
  uint8_t  targetMac[6]; // FF:FF:FF:FF:FF:FF for broadcast
  uint32_t swarmTick;    // Synced animation clock from Conductor
  uint32_t uptimeMs;
  uint8_t  slot;         // 1..N (0 = unassigned)
  uint8_t  mood;         // 0..6
  uint8_t  gesture;      // 0=none, 1=click, 2=double, 3=hold
  uint8_t  flags;        // bit0=showingLabel, bit1=sleeping, bit2=identify, bit3=acked
  char     label[16];    // Null-terminated ASCII (max 15 chars)
  char     subtext[20];  // Null-terminated ASCII (max 19 chars)
  uint8_t  checksum;     // XOR of bytes 0..63
};
```
