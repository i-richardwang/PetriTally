import { createHash } from "node:crypto";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface WorkerPackage {
  // Composite SHA-256 of wheel, pinned requirements, Python version, and host protocol.
  id: string;
  filename: string;
  digest: string;
  hostProtocol: number;
  python: string;
  requirements: string;
}

export class IncompatibleRuntime extends Error {}
export const HOST_PROTOCOL = 1;

export type Enrollment =
  | { kind: "enrolled"; token: string }
  | { kind: "signed-out" }
  | { kind: "taken" };

const WHEEL = /^seedctl-[^/\\]+\.whl$/;
const SHA256 = /^[a-f0-9]{64}$/;
const ANSWER_MS = 10_000;
const DOWNLOAD_MS = 5 * 60_000;

const within = (ms: number, signal: AbortSignal) =>
  AbortSignal.any([signal, AbortSignal.timeout(ms)]);

export function parseServer(input: string): string | null {
  const typed = input.trim();
  if (!typed) return null;
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed)
    ? typed
    : `https://${typed}`;
  const url = URL.parse(address);
  return url?.protocol === "https:" || url?.protocol === "http:"
    ? url.origin
    : null;
}

async function fieldsOf(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === "object" && body !== null
    ? (body as Record<string, unknown>)
    : {};
}

export function answers(fetch: Fetch, server: string): Promise<boolean> {
  return fetch(`${server}/healthz`, {
    redirect: "error",
    signal: AbortSignal.timeout(ANSWER_MS),
  }).then(
    (response) => response.ok,
    () => false,
  );
}

export async function describePackage(
  fetch: Fetch,
  server: string,
  signal: AbortSignal,
): Promise<WorkerPackage | null> {
  const response = await fetch(`${server}/worker-package.json`, {
    signal: within(ANSWER_MS, signal),
  });
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error(
      `The workbench did not describe its Worker package (${response.status})`,
    );
  const { id, filename, digest, hostProtocol, python, requirements } =
    await fieldsOf(response);
  if (hostProtocol !== HOST_PROTOCOL)
    throw new IncompatibleRuntime(
      "This workbench and Desktop use different Worker host protocols. Update the workbench and Desktop before serving.",
    );
  if (
    typeof id !== "string" ||
    !SHA256.test(id) ||
    typeof python !== "string" ||
    !/^3\.\d+\.\d+$/.test(python) ||
    typeof requirements !== "string" ||
    !requirements.trim() ||
    typeof filename !== "string" ||
    typeof digest !== "string" ||
    !WHEEL.test(filename) ||
    !SHA256.test(digest)
  )
    throw new Error("The workbench described no Worker package this app reads");
  return { id, filename, digest, hostProtocol, python, requirements };
}

export async function downloadPackage(
  fetch: Fetch,
  server: string,
  { filename, digest }: Pick<WorkerPackage, "filename" | "digest">,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const response = await fetch(`${server}/worker-package/${filename}`, {
    signal: within(DOWNLOAD_MS, signal),
  });
  if (!response.ok)
    throw new Error(
      `The workbench did not send its Worker package (${response.status})`,
    );
  const content = new Uint8Array(await response.arrayBuffer());
  if (createHash("sha256").update(content).digest("hex") !== digest)
    throw new Error(
      "The Worker package is not the one the workbench described",
    );
  return content;
}

/** Enrolls workerName for the signed-in account; re-enrolling the same name rotates its token. */
export async function enroll(
  fetch: Fetch,
  server: string,
  workerName: string,
  signal: AbortSignal,
): Promise<Enrollment> {
  const response = await fetch(`${server}/api/personal-workers`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workerId: workerName }),
    signal: within(ANSWER_MS, signal),
  });
  if (response.status === 401) return { kind: "signed-out" };
  if (response.status === 409) return { kind: "taken" };
  if (!response.ok)
    throw new Error(
      `The workbench did not enroll this computer (${response.status})`,
    );
  const { token } = await fieldsOf(response);
  if (typeof token !== "string" || !token)
    throw new Error("The workbench enrolled this computer without a token");
  return { kind: "enrolled", token };
}
