import { describe, expect, it } from "vitest";
import { createMacosSystem, parseSerialNumber } from "./macos-system.ts";

describe("macos system", () => {
  it("parses the serial number from ioreg output", () => {
    const ioreg = '    "IOPlatformUUID" = "ABC"\n    "IOPlatformSerialNumber" = "C02XK1ZZJGH5"\n';
    expect(parseSerialNumber(ioreg)).toBe("C02XK1ZZJGH5");
    expect(parseSerialNumber("nothing here")).toBeNull();
  });

  // Reads the real machine: run with MAC_AGENT_INTEGRATION=1.
  it.skipIf(process.env.MAC_AGENT_INTEGRATION !== "1")("reads this Mac's identity", () => {
    const identity = createMacosSystem().identity();
    expect(identity.userName.length).toBeGreaterThan(0);
    expect(identity.homeDir).toContain(identity.userName);
    expect(identity.hostNames.length).toBeGreaterThan(0);
  });
});
