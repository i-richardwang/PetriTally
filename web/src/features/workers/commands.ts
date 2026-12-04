import { getWorkerPackagePath } from "../../functions/workers";

export async function readWorkerInstallCommand(): Promise<string | null> {
  const packagePath = await getWorkerPackagePath();
  return packagePath === null
    ? null
    : `uv tool install --reinstall 'seedctl[yolo] @ ${window.location.origin}${packagePath}'`;
}

export function workerSetupCommand(workerId: string): string {
  return `seedctl worker setup ${workerId} --server ${window.location.origin}`;
}
