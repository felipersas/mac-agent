import { execFileSync } from "node:child_process";
import { homedir, hostname, userInfo } from "node:os";
import type { MachineIdentity } from "../domain/metrics.ts";
import type { SystemPort } from "../ports/index.ts";

/** Output of a read-only system command, or null when it fails. */
function read(command: string, args: string[]): string | null {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export function parseSerialNumber(ioreg: string): string | null {
  return /"IOPlatformSerialNumber"\s*=\s*"([^"]+)"/.exec(ioreg)?.[1] ?? null;
}

/**
 * Facts about this Mac that redaction must mask. Read once at startup with
 * read-only commands; anything unavailable is simply left out.
 */
export function createMacosSystem(): SystemPort {
  const names = [
    hostname(),
    read("/usr/sbin/scutil", ["--get", "ComputerName"]),
    read("/usr/sbin/scutil", ["--get", "LocalHostName"]),
  ].filter((name): name is string => name !== null && name !== "");
  const ioreg = read("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"]);
  const identity: MachineIdentity = {
    userName: userInfo().username,
    homeDir: homedir(),
    hostNames: [...new Set(names)],
    serialNumber: ioreg === null ? null : parseSerialNumber(ioreg),
  };
  return { identity: () => identity };
}
