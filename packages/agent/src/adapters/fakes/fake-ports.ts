import type { MachineIdentity } from "../../domain/metrics.ts";
import type { ClockPort, SystemPort } from "../../ports/index.ts";

/** A clock tests can move. */
export function createFakeClock(
  now: number,
  timeZone = "UTC",
): ClockPort & { advance(ms: number): void } {
  let current = now;
  return {
    now: () => current,
    timeZone: () => timeZone,
    advance(ms) {
      current += ms;
    },
  };
}

export const FAKE_IDENTITY: MachineIdentity = {
  userName: "felipe",
  homeDir: "/Users/felipe",
  hostNames: ["Felipes-MacBook-Pro.local"],
  serialNumber: "C02XK1ZZJGH5",
};

export function createFakeSystem(identity: MachineIdentity = FAKE_IDENTITY): SystemPort {
  return { identity: () => identity };
}
