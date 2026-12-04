import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { contentDigest } from "../infra/digest";

const PACKAGE_FOLDER = path.join(process.cwd(), "worker-package");
const WHEEL = /^seedctl-.+\.whl$/;

export interface WorkerPackage {
  id: string;
  hostProtocol: number;
  python: string;
  requirements: string;
  filename: string;
  digest: string;
  content: Uint8Array<ArrayBuffer>;
}

export async function readWorkerPackage(
  folder: string,
): Promise<WorkerPackage | null> {
  const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const wheels = names.filter((name) => WHEEL.test(name));
  const [filename] = wheels;
  if (filename === undefined) return null;
  if (wheels.length > 1)
    throw new Error(
      `${folder} holds ${wheels.length} worker packages; a workbench ships one`,
    );
  const content = new Uint8Array(await readFile(path.join(folder, filename)));
  const manifest = new Uint8Array(
    await readFile(path.join(folder, "runtime.json")),
  );
  const description = JSON.parse(new TextDecoder().decode(manifest)) as Record<
    string,
    unknown
  >;
  const { digest, hostProtocol, python, requirements } = description;
  if (
    description.filename !== filename ||
    digest !== contentDigest(content) ||
    typeof hostProtocol !== "number" ||
    !Number.isInteger(hostProtocol) ||
    typeof python !== "string" ||
    !/^3\.\d+\.\d+$/.test(python) ||
    typeof requirements !== "string" ||
    !requirements.trim()
  )
    throw new Error("The Worker runtime manifest does not match its package");
  return {
    id: contentDigest(manifest),
    filename,
    digest,
    hostProtocol,
    python,
    requirements,
    content,
  };
}

let shipped: Promise<WorkerPackage | null> | undefined;

/** Cached for process lifetime; the shipped wheel is immutable within an image. */
export function shippedWorkerPackage(): Promise<WorkerPackage | null> {
  shipped ??= readWorkerPackage(PACKAGE_FOLDER).catch((error) => {
    shipped = undefined;
    throw error;
  });
  return shipped;
}
