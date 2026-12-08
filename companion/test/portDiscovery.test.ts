import { describe, expect, it } from "vitest";
import { normalizeMacSerialPath, resolveConductorPort } from "../src/portDiscovery.js";
import { serializeDaemonCommand } from "../src/protocol.js";

describe("portDiscovery", () => {
  it("normalizes macOS /dev/tty.* paths to /dev/cu.* while leaving others intact", () => {
    expect(normalizeMacSerialPath("/dev/tty.usbmodem11301")).toBe("/dev/cu.usbmodem11301");
    expect(normalizeMacSerialPath("/dev/cu.usbmodem11301")).toBe("/dev/cu.usbmodem11301");
    expect(normalizeMacSerialPath("/dev/ttyACM0")).toBe("/dev/ttyACM0");
  });

  it("returns explicit port directly without scanning when explicitPort is not auto", async () => {
    let listed = false;
    const res = await resolveConductorPort({
      explicitPort: "/dev/tty.usbmodem14201",
      listPorts: async () => {
        listed = true;
        return [];
      },
    });
    expect(listed).toBe(false);
    expect(res).toEqual({ path: "/dev/cu.usbmodem14201", reason: "explicit" });
  });

  it("matches preferredMac against colon-separated or hex-stripped serialNumber and normalizes to /dev/cu.*", async () => {
    const ports = [
      { path: "/dev/tty.usbmodem11101", vendorId: "303a", serialNumber: "B8:F8:62:37:52:D0" },
      { path: "/dev/tty.usbmodem11301", vendorId: "303A", serialNumber: "90706984d948" },
      { path: "/dev/tty.Bluetooth-Incoming-Port", vendorId: undefined, serialNumber: undefined },
    ];

    const byColon = await resolveConductorPort({
      explicitPort: "auto",
      preferredMac: "90:70:69:84:D9:48",
      listPorts: async () => ports,
    });
    expect(byColon).toEqual({
      path: "/dev/cu.usbmodem11301",
      reason: "preferred_mac",
      serialNumber: "90706984d948",
    });

    const byHex = await resolveConductorPort({
      explicitPort: "auto",
      preferredMac: "b8f8623752d0",
      listPorts: async () => ports,
    });
    expect(byHex).toEqual({
      path: "/dev/cu.usbmodem11101",
      reason: "preferred_mac",
      serialNumber: "B8:F8:62:37:52:D0",
    });
  });

  it("falls back to first sorted Espressif VID 303a board and returns null when none plugged in", async () => {
    const res = await resolveConductorPort({
      explicitPort: "auto",
      preferredMac: "AA:BB:CC:DD:EE:FF",
      listPorts: async () => [
        { path: "/dev/tty.usbmodem11401", vendorId: "303a", serialNumber: "BBB2" },
        { path: "/dev/tty.usbmodem11201", vendorId: "303a", serialNumber: "AAA1" },
        { path: "/dev/cu.usbmodem11201", vendorId: "303a", serialNumber: "AAA1" },
        { path: "/dev/cu.usbserial-999", vendorId: "1a86", serialNumber: "OTHER" },
      ],
    });
    expect(res).toEqual({
      path: "/dev/cu.usbmodem11201",
      reason: "auto_first",
      serialNumber: "AAA1",
    });

    const empty = await resolveConductorPort({
      explicitPort: "auto",
      listPorts: async () => [
        { path: "/dev/cu.Bluetooth-Incoming-Port", vendorId: undefined, serialNumber: undefined },
      ],
    });
    expect(empty).toBeNull();
  });

  it("prioritizes preferredMac -> fallbackSuperMacs -> auto_first and serializes conductor_demote", async () => {
    expect(serializeDaemonCommand({ type: "conductor_demote" })).toBe(
      '{"type":"conductor_demote"}\n',
    );

    const ports = [
      { path: "/dev/tty.usbmodem11101", vendorId: "303a", serialNumber: "B8F8623752D0" },
      { path: "/dev/tty.usbmodem11401", vendorId: "303a", serialNumber: "9070698377A8" },
    ];

    // Preferred MAC offline -> picks fallbackSuperMacs (other Heltec Super-Node) over earlier C3 port!
    const fallbackSuper = await resolveConductorPort({
      explicitPort: "auto",
      preferredMac: "90:70:69:84:D9:48",
      fallbackSuperMacs: ["90:70:69:83:77:A8"],
      listPorts: async () => ports,
    });
    expect(fallbackSuper).toEqual({
      path: "/dev/cu.usbmodem11401",
      reason: "super_fallback",
      serialNumber: "9070698377A8",
    });
  });
});
