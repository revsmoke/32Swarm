# 32Swarm

**Tiny animated OLED desk buddies for your AI coding agents — over ~2 ms ESP-NOW, multi-mile 915 MHz LoRa, and Wi-Fi / Tailscale.**

Pull up a chair. No pop quizzes today — just a clean, step-by-step walkthrough to turn a handful of inexpensive ESP32 OLED boards into a living, blinking mission-control desk squad for **Claude Code (`CC:`)**, **Antigravity (`AGY:`)**, **OpenAI Codex CLI / Desktop (`CDX:`)**, or any terminal script you like to run.

Every time an AI agent starts thinking, edits a file, finishes a build, hits an error, or waits for your permission, one of your little screens makes a face at you. And if you wander away from your desk with a pocket LoRa board, your agents stay right in your hand — miles away over 915 MHz radio or anywhere on Earth over Tailscale.

---

## 1. The Cast of Characters (Hardware)

You can start with just **one** tiny ESP32-C3 OLED board (or even **zero** boards using Mock Mode!), and grow all the way up to a tri-radio desk + pocket swarm.

| Role | Board | Display | Key Pins | PlatformIO Env |
| :--- | :--- | :--- | :--- | :--- |
| **Desk Faces** (`#1–#4+`) | `0.42"` ESP32-C3 OLED | `72×40` SSD1306 (`0x3C`) | `SDA=GPIO5`, `SCL=GPIO6`, `BOOT=GPIO9`, Blue `LED=GPIO8` | `esp32c3_oled` |
| **Super-Conductor & Pocket LoRa Deck** | Heltec WiFi LoRa 32 **V4.3** (`ESP32-S3R2`) | `0.96"` `128×64` SSD1306 (`0x3C`) | `SDA=17`, `SCL=18`, `RST=21`, `Vext=36`, `PRG=GPIO0`, White `LED=GPIO35`, SX1262 915 MHz + FEM | `heltec_v4_super` |
| **Mobile AI Commander** | **CYD `2.8"`** (`ESP32-2432S028R`, dual-USB) | `320×240` `ST7789` Color TFT + `XPT2046` Touch | `BL=GPIO21`, `DAC Speaker=GPIO26`, RGB `LED=4/16/17`, `CH340/CP2102` UART | `cyd_28_commander` |

> **The Professor's Golden Rule (Read Twice, Fry Zero Boards):**
> **NEVER power on a Heltec V4.3 (or any LoRa transmitter) without screwing the 915 MHz antenna onto the connector first!** Transmitting into an open antenna jack can permanently damage the RF power amplifier. Antenna on *first*, USB cable *second*. Easy A+.
>
> **CYD Cable Tip:** Many `ESP32-2432S028R` boards omit the 5.1 kΩ USB-C CC resistors, so a direct USB-C ↔ USB-C cable from a MacBook won't even power them up! Use a **USB-A → USB-C (or Micro-USB) data cable** (or a simple USB-A hub) and macOS spots the `CH340`/`CP2102` port instantly.

**Best part about the firmware:** There are no separate "master" and "slave" builds to juggle.
- Flash **every** ESP32-C3 board with `esp32c3_oled`. Whichever board is plugged into your computer automatically promotes itself to **Conductor**; the rest boot as wireless **Satellites**.
- Flash **every** Heltec V4.3 board with `heltec_v4_super`. Plug one into USB and it becomes your **Tri-Radio Super-Conductor**; run the other on battery/USB power and it becomes your **Pocket Super-Satellite Command Deck**.
- Flash any **CYD `2.8"`** board with `cyd_28_commander` (right from the HUD's **Add & Flash Swarm Face (USB)** bay!) to turn it into your full-color touchscreen AI Commander.

**32Swarm Terminology (Quick Cheat Sheet):**
- **32Swarm** — The whole platform: firmware, Companion Daemon, Mission Control HUD, hooks, and MCP.
- **Swarm Face** — Any board with an OLED (or any kind of) display — our `0.42"` ESP32-C3 OLEDs, Heltec V4.3 `0.96"` Super-Nodes, and Virtual Overflow Swarm Faces in the HUD.
- **Swarm Tool** / **Swarm Sensor** *(planned for future hardware)* — Any headless board *without* a display, such as relays, actuators, audio buzzers, or environmental sensors.

---

## 2. How Everything Talks

Think of it like a small classroom where one student sits near the front and passes notes at lightning speed:

```text
  Claude Code / Antigravity / Codex / CLI (hooks/)
                         |
                         v
       +---------------------------------------+
       |   Companion Daemon & Web HUD (:4242)  |  <-- Browser (:4242) & MCP (HTTP /mcp & stdio)
       +-------------------+-------------------+
                           |
             USB Serial (115200) or Wi-Fi / Tailscale Funnel
                           |
                           v
       +---------------------------------------+
       |  Heltec V4.3 Tri-Radio Super-Conductor|  (or any USB ESP32-C3 Conductor)
       +---------+-------------------+---------+
                 |                   |
   2.4 GHz ESP-NOW (~2 ms)     915 MHz LoRa (multi-mile)
                 |                   |
                 v                   v
      +---------------------+  +------------------------------+
      | 0.42" ESP32-C3 OLED |  | Heltec V4.3 Pocket Satellite |
      | Desk Faces (#1..#4) |  | 128x64 Command Deck + PRG btn|
      +---------------------+  +------------------------------+
        ^-- Also reaches Companion directly over Wi-Fi / Tailscale
            automatically whenever out of 2.4 GHz ESP-NOW range!
```

---

## 3. Quick Start (The Guaranteed-A+ Guide)

### Step 1: Clone & Check Your Tools
You'll need [PlatformIO CLI](https://platformio.org/install/cli) (`pio`) for flashing hardware and **Node.js 20+** for the Companion Daemon.

```bash
git clone https://github.com/revsmoke/32Swarm.git
cd 32Swarm
```

### Step 2: Flash Your ESP32-C3 Desk Faces
Plug each `0.42"` ESP32-C3 OLED board into USB one at a time and run:

```bash
pio run -e esp32c3_oled -t upload
```

Each board will light up with a friendly blinking face. Leave one plugged into USB (or use a Heltec V4.3 as your Conductor below) and power the rest from any USB charger or hub. *(Prefer not to touch the terminal when adding more boards later? Use the built-in **Add & Flash Swarm Face (USB)** flasher right inside Mission Control below!)*

### Step 3: Flash Your Heltec V4.3 Super-Nodes *(Optional)*
First, **double-check that the 915 MHz antennas are screwed on tightly!** Then plug each Heltec V4.3 in and run:

```bash
pio run -e heltec_v4_super -t upload
```

Plug one Heltec into your computer (it automatically bridges **USB ↔ ESP-NOW ↔ 915 MHz LoRa**), and carry the second one around on battery or USB power.

### Step 4: Start the Companion Daemon & Open Mission Control

```bash
npm --prefix companion install
npm --prefix companion start
```

> **No hardware on your desk yet?** You can still take the entire dashboard for a spin right now with simulated boards:
> ```bash
> npm --prefix companion run mock
> ```

Now open **`http://127.0.0.1:4242`** in your browser. You'll see live pixel-accurate previews of every physical OLED, your Heltec `128×64` Super-Nodes (with one-click **Set Primary** pinning), one-click **Identify** buttons (flashes the real screen so you know which board is `#1` vs `#3`), a live hook/button activity feed, and a **Demo** toggle to watch the whole squad animate together.

The daemon defaults to **`CONDUCTOR_PORT=auto`**: it automatically finds your Espressif USB board and remembers your chosen `★ PRIMARY` Super-Conductor MAC across macOS reboots and USB port renumbering.

**Adding new boards? Use the built-in One-Click USB Firmware Flasher:**
Scroll to **Add & Flash Swarm Face (USB)** right inside Mission Control (`http://127.0.0.1:4242`). Plug in a brand-new Espressif board over USB and the HUD spots it automatically with a **`NEW BOARD`** badge and a one-click **Flash as Swarm Face (C3)** button — or pick any non-Conductor USB board and flash either **`0.42" ESP32-C3 Swarm Face`** or **`Heltec V4.3 Super-Node`** with live build/upload progress and console logs (protected by loopback-only `GET /api/flash/status` and `POST /api/flash/start` guards, and refuses to overwrite your active USB Conductor while connected).

### Auto-Start on macOS (Set & Forget)
Want 32Swarm running quietly in the background every time you log in — with zero terminal windows left open?

```bash
# Install and start the macOS LaunchAgent (auto-detects USB Conductor; add --lan for local Wi-Fi boards)
./hooks/swarm-daemon install --lan

# Handy day-to-day commands
./hooks/swarm-daemon status
./hooks/swarm-daemon logs -n 40
./hooks/swarm-daemon restart
./hooks/swarm-daemon uninstall
```

### Step 5: Connect Claude Code, Antigravity, Codex, or Any Command

All hooks are **strictly fail-open** (sub-second timeout, always exit `0`), so if you turn off the daemon, your editor never slows down or breaks. Board labels and Live Activity Feed events automatically tag each agent by source (`CC:`, `AGY:`, `CDX:`) so you can tell who's who at a glance.

- **Try the CLI right away** (wraps any build or test command with `coding` → `done` or `error` while preserving its exact exit code):
  ```bash
  ./hooks/swarm-face status
  ./hooks/swarm-face run Build -- npm --prefix companion test
  ```
- **Claude Code (`CC:`):** Copy the `"hooks"` block from [`hooks/claude-settings.example.json`](./hooks/claude-settings.example.json) into `~/.claude/settings.json` (replacing `/path/to/32Swarm` with your actual clone path). Multiple concurrent sessions automatically claim physical boards `#1–#4` and spill over into Virtual Faces!
- **Antigravity (`AGY:`):** Point `~/.gemini/config/hooks.json` at `hooks/agy-hook.sh` for `SessionStart`, `PreInvocation`, `PostToolUse` (`matcher: "*"`), and `Stop` (never `PreToolUse`). It always returns `{}` and exits `0`.
- **OpenAI Codex CLI & Codex Desktop (`CDX:`):** Merge [`hooks/codex-hooks.example.json`](./hooks/codex-hooks.example.json) into `~/.codex/hooks.json` (replacing `/path/to/32Swarm` with your actual clone path), then do the quick one-time trust approval via `/hooks` in Codex CLI or **Settings → Hooks** in Codex Desktop. Uses explicit `/usr/bin/curl` so it works reliably inside Codex Desktop too.
- **Instant Kill Switch:** Want total silence during a screen share without editing any JSON?
  ```bash
  ./hooks/swarm-face hooks off     # Zero-latency no-op for Claude, Antigravity & Codex
  ./hooks/swarm-face hooks status
  ./hooks/swarm-face hooks on
  ```

### Step 6: Wi-Fi & Tailscale (Zero Hardcoded Credentials)
Want your **Heltec V4.3 Super-Nodes** *or* your **`0.42"` ESP32-C3 Desk Faces** to stay synced from a coffee shop, office, or another room?
1. Open the **Wi-Fi & Tailscale Admin** panel right inside the Web HUD (`http://127.0.0.1:4242`).
2. It auto-detects your Mac's LAN IP, Tailscale Funnel URL, and connected USB Espressif boards.
3. **Smart Wi-Fi SSID Dropdown:** Pick a network from the dropdown — it combines your Mac's current & preferred Wi-Fi list with a live **Scan 2.4 GHz** straight from your connected ESP32/Heltec radio (defaulting to your Mac's current Wi-Fi if none is saved yet, plus a `Custom SSID…` option for hidden networks).
4. **ESP32 Compatibility Checker:** Before you flash a single byte, the HUD warns you if a network won't play nice with ESP32 Wi-Fi — **5 GHz / 6 GHz-only or MLO**, **802.1X Enterprise**, **WPA3-only**, **open / captive portals**, **Channels 12–14**, **non-ASCII characters** (like curly apostrophes), **weak RSSI**, or an SSID not heard by the board's 2.4 GHz scan — and offers a one-click button to switch to the strongest verified 2.4 GHz alternative nearby.
5. Enter your Wi-Fi password, companion URL, and Bearer token — credentials stay safely outside the git repo (`~/.config/swarm-faces/network.json`, `0600` permissions) and push straight over USB into NVS flash on **both Heltec V4.3 Super-Nodes and `0.42"` ESP32-C3 Desk Faces** with one click.
6. **Automatic C3 Wi-Fi Fallback & Self-Heal:** Any provisioned `0.42"` ESP32-C3 Desk Face stays on ~2 ms ESP-NOW while near your Conductor, and automatically switches to 2.4 GHz Wi-Fi / Tailscale HTTPS (`GET /api/remote/board`, lighting up a crisp teal **`WI-FI`** badge in the HUD, with `BOOT` clicks/ACKs pushed to `POST /api/remote/event`) whenever it's out of ESP-NOW range — and self-heals right back to ESP-NOW Channel 1 if Wi-Fi drops or you bring it back to your desk/USB.

For full LAN (`ALLOW_LAN=1`), `tailscale funnel 4242`, and the C3 fallback wire contract, read [`TAILSCALE_WIFI.md`](./TAILSCALE_WIFI.md).

---

## 4. Moods, Buttons & Swarm Tricks Cheat Sheet

### The 7 Animated Faces

| Mood | What You See on the OLED | Onboard LED Cue |
| :--- | :--- | :--- |
| `idle` | Expressive eyes with periodic blinks & synced glances | Off |
| `thinking` | Darting eyes + animated 3-dot progress bar | Soft slow blink |
| `coding` | Focused squinted eyes + scrolling code sparks | Off |
| `needs_input` | Wide alert eyes + bouncing `!` badge | Pulsing alert blink |
| `done` | Happy `^ ^` eyes + twinkling sparkles | Brief celebration flash |
| `error` | Dizzy `X X` eyes + screen shake | Rapid warning blink |
| `sleep` | Closed `- -` eyes + floating `z Z` | Off |

### Physical Button Gestures

**On any `0.42"` ESP32-C3 Desk Face (`BOOT` button, `GPIO 9`):**
- **Single Click** — Toggle between Animated Face view and Label/Status view.
- **Double Click** — Acknowledge an alert (`needs_input` / `error` → `idle`, LED off) and log `ACK` in the HUD.
- **Hold** — Toggle Sleep / Do Not Disturb mode.

**On the Heltec V4.3 Pocket LoRa Satellite (`PRG` button, `GPIO 0`):**
- **Single Click** — Cycle through active agent sessions → Overview grid → Focus view (or step through items in the Action Menu).
- **Double Click** — Instant remote **`ACK`** on the selected (or highest-priority alerting) session (or exit the Action Menu).
- **Hold** — Open the **Action Menu** (`ACK`, `PING`, `PROMOTE`, `SLEEP`, `BACK`), then hold again to fire the highlighted action over 915 MHz LoRa / Wi-Fi! *(If no sessions are active, holding sends a quick `PING` back to your desk.)*

### Virtual Overflow Faces, 5+ Face Auto-Pagination & Board Swapping
Running 5, 6, or 10 AI agents (or 5+ physical ESP32-C3 Swarm Faces!) at once? No problem:
- **Virtual Overflow Faces:** Sessions beyond your physical boards appear automatically in the Web HUD as live animated virtual OLEDs (and still sync to your Pocket LoRa deck!).
- **5+ Swarm Face Auto-Pagination on Super-Nodes:** Every online physical Swarm Face — even a brand-new idle board with no session yet — syncs to both `SUPER-CND` and `SUPER-SAT` (and their virtual HUD mirrors). When 5–8 Swarm Faces/sessions are active, `SUPER-CND` and `SUPER-SAT` Overview automatically paginate 4 rows per page every 3.5 seconds (`1/2`, `2/2`) while `SUPER-SAT` Focus slides its 4-pill top window (`+N` / `p2`) so every single face stays reachable.
- **One-Click Swapping:** Use the dropdown on any physical board card to swap two boards instantly, or send any Virtual Overflow agent straight onto a physical desk board.

### Automatic `SUPER-CND` Failover, Auto-Failback & `★ PRIMARY` Selector
Running two Heltec V4.3 Super-Nodes? You never have to babysit which one is in charge:
- **Sticky `★ PRIMARY` Conductor:** Pick your desk's main Conductor right in the Web HUD by clicking **Set Primary** on any Super-Node card (or call `POST /api/super/:mac/primary`). Your choice is saved locally in `~/.config/swarm-faces/network.json`, so it stays sticky across reboots and accidental unplugs — temporary failover never overwrites it.
- **Automatic Failover:** Unplug your Primary `SUPER-CND` mid-session and your backup Heltec promotes itself to `SUPER-CND` so desk faces and active sessions keep rolling. In the HUD, the unplugged Primary flips right away to dashed red **`★ PRIMARY · OFFLINE`**, the active backup shows **`SUPER-CND`** with an amber **`ACTIVE FAILOVER`** badge, and the topbar pill turns amber (`Failover · <port> (waiting <MAC>)`).
- **Seamless Auto-Failback (USB & Wi-Fi) + Instant Demote:** The moment your original Primary comes back — plugged into USB or checking in over Wi-Fi / Tailscale — the daemon immediately sends `conductor_demote` to return the backup cleanly to **`SUPER-SAT`** (zero dual-conductor radio conflicts), hands `SUPER-CND` back to your Primary, and resyncs every active board mood and session.

### Micro-Messages (Timed OLED Popups)
Want to beam a quick custom note ("Deploy live!", "Lunch in 5m", or an alert from a script/MCP tool) straight onto your desk OLEDs and Pocket LoRa deck?
- **From the Web HUD:** Use the **Micro-Message** bar at the top of `http://127.0.0.1:4242` (pick `All Boards`, `Super-Nodes Only`, or a specific `#1–#4` slot, set a short title + message + `5s/8s/15s` timer, and click **Send Message**).
- **From curl / any script:**
  ```bash
  curl -s -X POST http://127.0.0.1:4242/api/boards/message \
    -H 'Content-Type: application/json' \
    -d '{"target":"all","title":"Deploy","text":"v2.1 is live!","mood":"done","durationMs":8000}'
  ```
- **From AI Agents via MCP:** Just ask your AI assistant to call `swarm_send_micro_message`!

### Interactive Questions (Yes/No & Multiple Choice)
Now your AI agents (or scripts — or *you* from the dashboard!) don't just *show* status on your OLEDs — they can **ask you a question and get your real hardware button press back**:
- **From the Web HUD:** Flip the Command Deck mode toggle from `Note` → **`Ask`**, pick a target (`All Boards`, `Super-Nodes Only`, or a specific `#2..#6` Swarm Face), type a short question + `2–4` comma-separated options (`Yes, No` or `Ship, Dry-Run, Skip`), choose a timeout (`30s/60s/120s`), and click **Ask Boards**.
- **Answering on Physical Hardware (`BOOT` on ESP32-C3 / `PRG` on Heltec V4.3):**
  - **Single Click** — Cycle through the answer options on screen (`> Yes`, `> No`, `> Skip`).
  - **Press & Hold** — Lock in and submit your highlighted choice! That board flashes **`✓ SENT`**, logs the answer in the HUD (`Q&A`), and **first-answer-wins** immediately clears the question from every other board across ESP-NOW, 915 MHz LoRa, and Wi-Fi.
  - **Double Click** — Dismiss / cancel the question.
  - *(Prefer your mouse? Click any tactile option keycap or **Cancel** right inside the docked Active Question Banner in Mission Control!)*
- **From curl / any script** (set `"wait": true` to block until a physical button press or HUD click returns the chosen answer!):
  ```bash
  curl -s -X POST http://127.0.0.1:4242/api/questions \
    -H 'Content-Type: application/json' \
    -d '{"target":"all","prompt":"Deploy v2.4?","options":["Ship","Dry-Run","Skip"],"timeoutMs":60000,"wait":true}'
  ```
- **From AI Agents via MCP:** Claude Code, Antigravity, or Codex can call **`swarm_ask_question`** (defaults to `waitForAnswer: true`, so the agent pauses until you click & hold your answer on a desk OLED or pocket LoRa deck and then acts directly on your reply!), check history via **`swarm_get_question_status`**, or read the live **`swarm://questions`** resource.

### Dynamic Swarm Roster (Add / Remove Faces & Super-Nodes)
Growing your squad to 6, 8, or more boards — or pulling one off your desk for a hardware experiment — takes one click and zero restarts:
- **Auto-Enroll on Flash:** Flashing any new ESP32-C3 Swarm Face or Heltec V4.3 `SUPER-SAT` via **Add & Flash Swarm Face (USB)** automatically captures its MAC, enrolls it into the live swarm, syncs it to your Super-Nodes, and replays any active `Ask All` question the moment it boots.
- **One-Click Remove & Restore:** Click **`×`** on any Swarm Face card (or **Remove** on any `SUPER-SAT`; your active `SUPER-CND` is safely protected from accidental removal). Any bound agent session cleanly shifts to Virtual Overflow instead of disappearing, and removed MACs stay excluded across reboots in `~/.config/swarm-faces/roster.json` (`0600`). If a removed board is still powered nearby, the HUD's **Removed Nodes** tray lights up a teal **`NEARBY`** badge with a one-click **Add to Swarm** button — or type any MAC into the inline **Add by MAC** bar right inside the USB Flasher bay.
- **REST API & MCP:** Manage the roster programmatically via loopback-only `GET /api/swarm/roster`, `POST /api/swarm/nodes`, and `DELETE /api/swarm/nodes/:mac` (accepts a MAC or `#slot`), or ask an AI agent to call **`swarm_list_roster`**, **`swarm_add_node`**, **`swarm_remove_node`**, or read **`swarm://roster`**.

### CYD 2.8" Mobile AI Commander (A2UI + Voice & Chimes)
Want a vibrant `320×240` color touchscreen sidekick that doesn't just show eyes — it **speaks briefings aloud** and renders interactive touch cards on the fly?
- **Autonomous Commander Agent Harness:** Listens to every hook, board mood, alert, and hardware question, turns swarm activity into plain-English commentary, and dynamically renders **`a2ui.org`-inspired** touch surfaces in priority order: active **Hardware Questions** (tap `Yes`/`No`/`Skip` right on the screen!) → custom **MCP/HUD A2UI cards** → live **Alerts** (`ACK Alert`) → full-color **Super Face** / **8-Tile Overview**!
- **GPIO 26 Chimes & Mac-Rendered Voice:** Plays crisp synthesized audio chimes on `GPIO 26` and streams **8 kHz 8-bit PCM TTS** rendered natively on your Mac (`/usr/bin/say` + `/usr/bin/afconvert`, zero cloud APIs or npm bloat) over Wi-Fi or Tailscale (`GET /api/cyd/sync`, `GET /api/cyd/audio/:id`, `POST /api/cyd/action`).
- **Automatic ESP-NOW Super Swarm Face Fallback:** Whenever Wi-Fi isn't provisioned or drops out, the CYD seamlessly falls back to ESP-NOW Channel 1 as a giant full-color Super Swarm Face!
- **One-Click Flash, Provision & HUD Preview:** Mission Control detects `CH340`/`CP2102` CYD boards cleanly (never colliding with your Espressif USB Conductor), flashes `cyd_28_commander` and provisions Wi-Fi/Tailscale credentials over USB, and includes a live **`CYD 2.8" Mobile Commander (A2UI + Audio)`** bay to preview the screen, test chimes/speech, or push A2UI demos.
- **From AI Agents via MCP:** Call **`swarm_cyd_render_a2ui`** (supports `waitForAction: true` to pause for a touchscreen button tap!), **`swarm_cyd_speak`**, **`swarm_cyd_status`**, or read **`swarm://cyd`**.

---

## 5. 32Swarm MCP Server & Built-In MCP Client

32Swarm speaks the latest **Model Context Protocol (MCP)** in **both directions**:
1. **32Swarm MCP Server** — Let Claude Code, OpenAI Codex, or Antigravity inspect your live boards, run full system diagnostics (`swarm_diagnose_system`), scan 2.4 GHz Wi-Fi, manage your Swarm Roster (`swarm_list_roster` / `swarm_add_node` / `swarm_remove_node`), render interactive A2UI surfaces & speak aloud on the CYD (`swarm_cyd_render_a2ui` / `swarm_cyd_speak`), identify hardware, beam micro-messages, or ask interactive Yes/No & multiple-choice questions (`swarm_ask_question`) straight on your physical OLEDs!
   - **Streamable HTTP (recommended, localhost-only):** `http://127.0.0.1:4242/mcp` (**19 tools, 9 resources, 3 setup/troubleshooting prompts** — strictly protected against DNS rebinding and external proxy headers).
   - **Stdio fallback:** `npm --prefix /path/to/32Swarm/companion run mcp:stdio` (proxies cleanly to the running daemon on `:4242` so it never fights over USB Serial!).

**Quick Client Snippets:**
- **Claude Code:**
  ```bash
  claude mcp add --transport http 32swarm http://127.0.0.1:4242/mcp
  ```
- **OpenAI Codex (`~/.codex/config.toml`):**
  ```toml
  [mcp_servers.32swarm]
  url = "http://127.0.0.1:4242/mcp"
  ```
- **Antigravity (`mcp_config.json`):**
  ```json
  {
    "mcpServers": {
      "32swarm": { "serverUrl": "http://127.0.0.1:4242/mcp" }
    }
  }
  ```

2. **Built-In MCP Client (External MCP Servers Panel):**
   Scroll to **MCP Server & External MCP Clients** in the Web HUD (`http://127.0.0.1:4242`) to connect 32Swarm to *other* Streamable HTTP or Stdio MCP servers (configs saved outside git in `~/.config/swarm-faces/mcp-clients.json` with `0600` permissions and masked headers/env), run any discovered tool, and click **Run & Send to Boards** to pipe the result straight onto your physical OLEDs!

---

## 6. Running the Tests

We keep both the C++ firmware logic and the Node/TypeScript companion covered with fast automated tests:

```bash
# 1. Firmware core & LoRa protocol C++ unit tests (runs natively on your computer)
pio test -e native

# 2. Companion Daemon TypeScript check + Vitest suite
npm --prefix companion run typecheck
npm --prefix companion test

# 3. End-to-end Web HUD browser test (requires playwright-cli)
bash companion/test/hud.browser.sh
```

---

## 7. Deep-Dive Reference Docs

| Document | What's Inside |
| :--- | :--- |
| [`PROTOCOL.md`](./PROTOCOL.md) | `v1` USB JSON-Lines & 65-byte ESP-NOW binary wire contract |
| [`LORA_PROTOCOL.md`](./LORA_PROTOCOL.md) | `v2` 68-byte 915 MHz LoRa packet layout, CRC-16, and remote bridge endpoints |
| [`TAILSCALE_WIFI.md`](./TAILSCALE_WIFI.md) | Step-by-step LAN Wi-Fi, Tailscale Funnel HTTPS, Bearer auth, and NVS provisioning |
| [`hooks/README.md`](./hooks/README.md) | `swarm-face` CLI flags, Claude Code, Antigravity & Codex hooks, and kill switch |
| [`LICENSE`](./LICENSE) | Share-alike credit license + AI training hall-pass clause (worth a chuckle!) |

---

Built with care by **Bryan Rice (`revsmoke`)** — go build something that blinks back at you.
