import { run } from "./commands";
import { resource } from "./resources";
import { IncompatibleRuntime, type WorkerPackage } from "./workbench";

export class GpuUnavailable extends IncompatibleRuntime {}

export interface Hardware {
  nvidia: boolean;
  /** CUDA driver API version and the highest visible compute capability. */
  driver: number;
  capability: number;
}

export interface WindowsTarget {
  backend: "cpu" | "cu126" | "cu130";
  limitation?: "driver" | "unsupported";
}
export interface RuntimePackage extends WorkerPackage {
  windows?: WindowsTarget;
}

export function windowsTarget({
  nvidia,
  driver,
  capability,
}: Hardware): WindowsTarget {
  if (!nvidia) return { backend: "cpu" };
  if (!capability || driver < 12000)
    return { backend: "cpu", limitation: "driver" };
  if (driver >= 13000 && capability >= 75) return { backend: "cu130" };
  // Blackwell requires CUDA 12.8 or newer. The pinned Windows wheels ship
  // cu126 and cu130, so this case needs a newer driver.
  if (capability >= 100) return { backend: "cpu", limitation: "driver" };
  if (capability >= 50) return { backend: "cu126" };
  return { backend: "cpu", limitation: "unsupported" };
}

export async function forComputer(
  shipped: WorkerPackage,
  signal: AbortSignal,
): Promise<RuntimePackage> {
  if (process.platform !== "win32") return shipped;
  const { stdout } = await run(resource("windows-gpu.exe"), [], {
    env: process.env,
    signal,
  });
  const windows = windowsTarget(JSON.parse(stdout));
  // Legacy Windows installations have a bare manifest ID. Keep them intact
  // while a candidate for this hardware is installed and verified.
  return { ...shipped, id: `${shipped.id}-${windows.backend}`, windows };
}
