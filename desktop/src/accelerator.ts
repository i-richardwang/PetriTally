import { run } from "./commands";
import { resource } from "./resources";
import { IncompatibleRuntime, type WorkerPackage } from "./workbench";

export class GpuUnavailable extends IncompatibleRuntime {}

interface WindowsHardware {
  nvidia: boolean;
  driver: number;
  capabilities: readonly number[];
}

type CpuLimitation = "driver" | "unsupported";
type WindowsTarget =
  | { backend: "cpu"; limitation?: CpuLimitation }
  | { backend: "cu126" | "cu130" };

export interface WindowsTrainingDevice {
  id: string;
  name: string;
  limitation?: CpuLimitation;
}

export interface RuntimePackage {
  id: string;
  manifest: WorkerPackage;
  windows?: WindowsTarget;
}

// Compute capabilities of x64 PC GPUs supported by the pinned PyTorch wheels.
// https://github.com/pytorch/pytorch/blob/v2.13.0/RELEASE.md#release-compatibility-matrix
const turingThroughHopper = [75, 80, 86, 89, 90];
const cudaWheels = [
  {
    backend: "cu130",
    driver: 13000,
    capabilities: [...turingThroughHopper, 100, 103, 120, 121],
  },
  {
    backend: "cu126",
    driver: 12000,
    capabilities: [50, 52, 60, 61, 70, ...turingThroughHopper],
  },
] as const;

export function windowsTarget({
  nvidia,
  driver,
  capabilities,
}: WindowsHardware): WindowsTarget {
  if (!nvidia) return { backend: "cpu" };
  const compatible = cudaWheels.filter((wheel) =>
    wheel.capabilities.some((capability) => capabilities.includes(capability)),
  );
  const wheel = compatible.find((candidate) => driver >= candidate.driver);
  if (wheel) return { backend: wheel.backend };
  return {
    backend: "cpu",
    limitation:
      !capabilities.length || compatible.length ? "driver" : "unsupported",
  };
}

export async function resolveRuntimePackage(
  shipped: WorkerPackage,
  signal: AbortSignal,
): Promise<RuntimePackage> {
  if (process.platform !== "win32")
    return { id: shipped.id, manifest: shipped };
  const { stdout } = await run(resource("windows-gpu.exe"), [], {
    env: process.env,
    signal,
  });
  const hardware = JSON.parse(stdout);
  if (
    typeof hardware?.nvidia !== "boolean" ||
    !Number.isInteger(hardware.driver) ||
    !Array.isArray(hardware.capabilities) ||
    !hardware.capabilities.every(Number.isInteger)
  )
    throw new Error("Invalid Windows GPU probe result");
  const windows = windowsTarget(hardware);
  return { manifest: shipped, id: `${shipped.id}-${windows.backend}`, windows };
}

export async function verifyTrainingDevice(
  seedctl: string,
  target: WindowsTarget | undefined,
  signal: AbortSignal,
): Promise<WindowsTrainingDevice | null> {
  if (!target) return null;
  if (target.backend === "cpu")
    return { id: "cpu", name: "CPU", limitation: target.limitation };
  const { stdout } = await run(seedctl, ["worker", "probe-device"], {
    signal,
    env: process.env,
  });
  const answer = JSON.parse(stdout);
  if (typeof answer?.error === "string") throw new GpuUnavailable(answer.error);
  if (
    typeof answer?.id !== "string" ||
    !/^cuda:\d+$/.test(answer.id) ||
    typeof answer.name !== "string" ||
    !answer.name
  )
    throw new Error("Invalid CUDA verification result");
  return { id: answer.id, name: answer.name };
}

export async function bindTrainingDevice(
  seedctl: string,
  home: string,
  name: string,
  device: WindowsTrainingDevice,
  signal: AbortSignal,
): Promise<void> {
  await run(seedctl, ["worker", "set-device", name, device.id], {
    signal,
    env: {
      ...process.env,
      SEEDBUDDY_HOME: home,
    },
  });
}
