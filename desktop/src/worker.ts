import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { run } from "./commands";

export interface WorkerStatus {
  // Active: starting, running, training. Terminal: stopped, failed, unenrolled, suspended, incompatible.
  state: string;
  detail?: string;
}

const STATUS_POLL_MS = 2_000;
// Exceeds Python's cooperative shutdown deadline so it can finish execution cleanup.
const STOP_GRACE_MS = 40_000;

export function workerNameFor(hostname: string, suffix: string): string {
  const base = hostname
    .replace(/\.local$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "computer"}-${suffix}`;
}

function isWorkerStatus(
  value: unknown,
): value is WorkerStatus & { pid: number; hostRun: string } {
  if (typeof value !== "object" || value === null) return false;
  const { state, detail, pid, hostRun } = value as Record<string, unknown>;
  return (
    typeof pid === "number" &&
    Number.isSafeInteger(pid) &&
    pid > 0 &&
    typeof hostRun === "string" &&
    typeof state === "string" &&
    (detail === undefined || typeof detail === "string")
  );
}

/**
 * Manages a foreground `seedctl` child process. Closing stdin triggers
 * shutdown; ownership is retained until exit even if stop() times out.
 */
export class HostedWorker {
  readonly #seedctl: () => string;
  readonly #home: string;
  #running: { child: ChildProcess; ended: Promise<void> } | null = null;

  constructor(seedctl: () => string, home: string) {
    this.#seedctl = seedctl;
    this.#home = home;
  }

  get #env(): NodeJS.ProcessEnv {
    return { ...process.env, SEEDBUDDY_HOME: this.#home };
  }

  async configure(
    workerName: string,
    server: string,
    token: string,
    device: string,
    signal: AbortSignal,
  ): Promise<void> {
    await run(
      this.#seedctl(),
      [
        "worker",
        "setup",
        workerName,
        "--server",
        server,
        "--device",
        device,
        "--no-service",
        "--force",
      ],
      { env: this.#env, input: `${token}\n`, signal },
    );
  }

  // Match SEEDBUDDY_HOST_RUN (and PID on Unix) to ignore stale status.json files.
  async #status(
    workerName: string,
    hostRun: string,
    pid: number | undefined,
  ): Promise<WorkerStatus | null> {
    if (pid === undefined) return null;
    const file = path.join(this.#home, "profiles", workerName, "status.json");
    try {
      const status: unknown = JSON.parse(await readFile(file, "utf8"));
      if (
        !isWorkerStatus(status) ||
        // On Windows, seedctl.exe wraps Python, which writes its own PID; rely on SEEDBUDDY_HOST_RUN.
        (process.platform !== "win32" && status.pid !== pid) ||
        status.hostRun !== hostRun
      )
        return null;
      return status.detail === undefined
        ? { state: status.state }
        : { state: status.state, detail: status.detail };
    } catch {
      return null;
    }
  }

  start(
    workerName: string,
    onStatus: (status: WorkerStatus) => void,
    onExit: (status: WorkerStatus | null) => void,
  ): void {
    if (this.#running !== null) throw new Error("A Worker is still running");
    const hostRun = randomUUID();
    const child = spawn(
      this.#seedctl(),
      ["worker", "run", workerName, "--hosted"],
      {
        env: { ...this.#env, SEEDBUDDY_HOST_RUN: hostRun },
        stdio: ["pipe", "ignore", "pipe"],
        windowsHide: true,
      },
    );
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4000);
    });
    child.stdin?.on("error", () => {});
    let failure: Error | null = null;
    let over = false;
    const exited = new Promise<number | null>((resolve) => {
      child.once("exit", resolve);
      child.once("error", (error) => {
        failure = error;
        if (child.pid === undefined) resolve(null);
      });
    });

    let reported = "";
    const watch = setInterval(() => {
      void this.#status(workerName, hostRun, child.pid).then((status) => {
        const key = JSON.stringify(status);
        if (status === null || key === reported || over) return;
        reported = key;
        onStatus(status);
      });
    }, STATUS_POLL_MS);
    const running = {
      child,
      ended: exited.then(async (code) => {
        over = true;
        clearInterval(watch);
        // Bound stderr draining after exit so a descendant holding the pipe
        // open cannot block completion.
        await new Promise<void>((resolve) => {
          const stream = child.stderr;
          if (!stream || stream.destroyed) return resolve();
          const timer = setTimeout(() => {
            stream.destroy();
            resolve();
          }, 100);
          stream.once("close", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        if (code !== 0)
          failure ??= new Error(stderr.trim() || `Worker exited with ${code}`);
        const status = await this.#status(workerName, hostRun, child.pid);
        onExit(
          status && !["running", "training", "starting"].includes(status.state)
            ? status
            : failure
              ? { state: "failed", detail: failure.message }
              : status,
        );
        if (this.#running === running) this.#running = null;
      }),
    };
    this.#running = running;
  }

  /**
   * Requests cleanup and waits for exit. A timeout retains the owner: killing
   * it would release the profile lock without proving its executions ended.
   */
  async stop(): Promise<void> {
    const running = this.#running;
    if (running === null) return;
    const { child } = running;
    child.stdin?.end();
    let overdue: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        running.ended,
        new Promise<never>((_, reject) => {
          overdue = setTimeout(
            () => reject(new Error("Worker cleanup is still in progress")),
            STOP_GRACE_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(overdue);
    }
  }

  drain(): void {
    this.#running?.child.stdin?.write("drain\n");
  }
}
