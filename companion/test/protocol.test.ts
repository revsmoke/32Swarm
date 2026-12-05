import { describe, expect, it } from "vitest";
import {
  SWARM_MOODS,
  SWARM_GESTURES,
  isSwarmMood,
  isSwarmGesture,
  normalizeMac,
  serializeDaemonCommand,
  parseConductorLine,
  type DaemonCommand,
} from "../src/protocol.js";

describe("protocol", () => {
  it("exposes all 7 moods and 3 gestures matching PROTOCOL.md", () => {
    expect(SWARM_MOODS).toEqual([
      "idle",
      "thinking",
      "coding",
      "needs_input",
      "done",
      "error",
      "sleep",
    ]);
    expect(SWARM_GESTURES).toEqual(["click", "double", "hold"]);
    expect(isSwarmMood("coding")).toBe(true);
    expect(isSwarmMood("panic")).toBe(false);
    expect(isSwarmGesture("double")).toBe(true);
    expect(isSwarmGesture("triple")).toBe(false);
  });

  it("normalizes and validates MAC addresses", () => {
    expect(normalizeMac("b8:f8:62:37:52:d0")).toBe("B8:F8:62:37:52:D0");
    expect(normalizeMac(" B8:F8:62:38:61:64 ")).toBe("B8:F8:62:38:61:64");
    expect(normalizeMac("invalid-mac")).toBeNull();
    expect(normalizeMac("B8:F8:62:38:61")).toBeNull();
  });

  it("serializes conductor_hello, set_board, and broadcast_mood as JSON-Lines", () => {
    const hello: DaemonCommand = { type: "conductor_hello", tick: 42 };
    expect(serializeDaemonCommand(hello)).toBe(
      '{"type":"conductor_hello","tick":42}\n',
    );

    const setBoard: DaemonCommand = {
      type: "set_board",
      mac: "b8:f8:62:38:61:64",
      slot: 2,
      mood: "thinking",
      label: "ClaudeCodeVeryLongLabel",
      subtext: "Writing unit tests right now!",
      identify: false,
    };
    const serialized = serializeDaemonCommand(setBoard);
    expect(serialized.endsWith("\n")).toBe(true);
    const parsed = JSON.parse(serialized.trim());
    expect(parsed).toEqual({
      type: "set_board",
      mac: "B8:F8:62:38:61:64",
      slot: 2,
      mood: "thinking",
      label: "ClaudeCodeVeryL", // max 15 chars
      subtext: "Writing unit tests ", // max 19 chars
      identify: false,
    });

    const broadcast: DaemonCommand = {
      type: "broadcast_mood",
      mood: "done",
      label: "Swarm",
      subtext: "All green!",
    };
    expect(serializeDaemonCommand(broadcast)).toBe(
      '{"type":"broadcast_mood","mood":"done","label":"Swarm","subtext":"All green!"}\n',
    );
  });

  it("parses valid board_seen messages from conductor and satellite", () => {
    const line =
      '{"type":"board_seen","mac":"b8:f8:62:37:52:d0","role":"conductor","slot":1,"mood":"idle","showingLabel":false,"sleeping":false,"rssi":0,"uptime":12345}';
    expect(parseConductorLine(line)).toEqual({
      type: "board_seen",
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
      slot: 1,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: 0,
      uptime: 12345,
    });
  });

  it("parses valid button gesture messages", () => {
    const line =
      '{"type":"button","mac":"B8:F8:62:38:61:64","gesture":"double","showingLabel":false,"sleeping":false,"acked":true}';
    expect(parseConductorLine(line)).toEqual({
      type: "button",
      mac: "B8:F8:62:38:61:64",
      gesture: "double",
      showingLabel: false,
      sleeping: false,
      acked: true,
    });
  });

  it("ignores # debug lines, blank lines, invalid JSON, and malformed payloads cleanly", () => {
    expect(parseConductorLine("# ESP-NOW initialized on ch 1")).toBeNull();
    expect(parseConductorLine("   # indented comment")).toBeNull();
    expect(parseConductorLine("")).toBeNull();
    expect(parseConductorLine("   \r\n")).toBeNull();
    expect(parseConductorLine("{not valid json")).toBeNull();
    expect(parseConductorLine('{"type":"unknown","foo":1}')).toBeNull();
    expect(
      parseConductorLine(
        '{"type":"board_seen","mac":"BAD","role":"conductor","slot":1,"mood":"idle","showingLabel":false,"sleeping":false,"rssi":0,"uptime":1}',
      ),
    ).toBeNull();
    expect(
      parseConductorLine(
        '{"type":"board_seen","mac":"B8:F8:62:37:52:D0","role":"conductor","slot":1,"mood":"bogus","showingLabel":false,"sleeping":false,"rssi":0,"uptime":1}',
      ),
    ).toBeNull();
    expect(
      parseConductorLine(
        '{"type":"button","mac":"B8:F8:62:38:61:64","gesture":"shake"}',
      ),
    ).toBeNull();
  });

  it("serializes LoRa v2 session_sync, session_remove, and wifi_config commands", () => {
    const sync = serializeDaemonCommand({
      type: "session_sync",
      sid: "12345678-aaaa-bbbb-cccc-001122334455",
      slot: 0,
      mood: "coding",
      label: "overflow-agent-long",
      subtext: "Write something long here",
      hook: "PreToolUse",
    });
    expect(sync.endsWith("\n")).toBe(true);
    const parsedSync = JSON.parse(sync.trim());
    expect(parsedSync).toEqual({
      type: "session_sync",
      sid: "001122334455", // last 12 chars per LORA_PROTOCOL.md
      slot: 0,
      mood: "coding",
      label: "overflow-agent-",
      subtext: "Write something lon",
      hook: "PreToolUse",
    });

    const rem = serializeDaemonCommand({
      type: "session_remove",
      sid: "12345678-aaaa-bbbb-cccc-001122334455",
    });
    expect(JSON.parse(rem.trim())).toEqual({
      type: "session_remove",
      sid: "001122334455",
    });

    const wifi = serializeDaemonCommand({
      type: "wifi_config",
      ssid: "MyWiFi",
      pass: "secret",
      url: "https://mac.tailnet.ts.net",
      token: "tok-123",
    });
    expect(JSON.parse(wifi.trim())).toEqual({
      type: "wifi_config",
      ssid: "MyWiFi",
      pass: "secret",
      url: "https://mac.tailnet.ts.net",
      token: "tok-123",
    });

    const superId = serializeDaemonCommand({
      type: "super_identify",
      mac: "90:70:69:83:77:a8",
    });
    expect(superId).toBe('{"type":"super_identify","mac":"90:70:69:83:77:A8"}\n');
  });

  it("parses LoRa v2 super_seen and remote_action messages and rejects invalid actions", () => {
    expect(
      parseConductorLine(
        '{"type":"super_seen","mac":"90:70:69:83:77:a8","role":"super_satellite","rssi":-42,"snr":10.5,"battPct":88,"battMv":4060,"sessions":4,"uptime":12345}',
      ),
    ).toEqual({
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -42,
      snr: 10.5,
      battPct: 88,
      battMv: 4060,
      sessions: 4,
      uptime: 12345,
    });

    expect(
      parseConductorLine(
        '{"type":"remote_action","mac":"90:70:69:83:77:A8","sid":"demo-ses-3","action":"ack","rssi":-42,"snr":10.5}',
      ),
    ).toEqual({
      type: "remote_action",
      mac: "90:70:69:83:77:A8",
      sid: "demo-ses-3",
      action: "ack",
      rssi: -42,
      snr: 10.5,
    });

    expect(
      parseConductorLine(
        '{"type":"remote_action","mac":"90:70:69:83:77:A8","sid":"","action":"ping","rssi":-42,"snr":10.5}',
      ),
    ).toEqual({
      type: "remote_action",
      mac: "90:70:69:83:77:A8",
      sid: "",
      action: "ping",
      rssi: -42,
      snr: 10.5,
    });

    expect(
      parseConductorLine(
        '{"type":"remote_action","mac":"90:70:69:83:77:A8","sid":"","action":"ack","rssi":-42,"snr":10.5}',
      ),
    ).toBeNull();

    expect(
      parseConductorLine(
        '{"type":"remote_action","mac":"90:70:69:83:77:A8","sid":"demo-ses-3","action":"explode","rssi":-42,"snr":10.5}',
      ),
    ).toBeNull();
  });
});
