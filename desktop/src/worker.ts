import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { run } from "./commands";

export interface WorkerStatus {
  // Active: starting, running, training. Terminal: stopped, failed, unenrolled, suspended, incompatible.
  state: string;
  detail?: string;
}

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

function isWorkerStatus(value: unknown): value is WorkerStatus {
  if (typeof value !== "object" || value === null) return false;
  const { state, detail } = value as Record<string, unknown>;
  return (
    typeof state === "string" &&
    [
      "starting",
      "running",
      "training",
      "stopped",
      "failed",
      "unenrolled",
      "suspended",
      "incompatible",
    ].includes(state) &&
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

  start(
    workerName: string,
    onStatus: (status: WorkerStatus) => void,
    onExit: (status: WorkerStatus | null) => void,
  ): void {
    if (this.#running !== null) throw new Error("A Worker is still running");
    const child = spawn(
      this.#seedctl(),
      ["worker", "run", "--hosted", workerName],
      {
        env: this.#env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4000);
    });
    child.stdin?.on("error", () => {});
    let failure: Error | null = null;

    const exited = new Promise<number | null>((resolve) => {
      child.once("exit", resolve);
      child.once("error", (error) => {
        failure = error;
        if (child.pid === undefined) resolve(null);
      });
    });

    let status: WorkerStatus | null = null;
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      let event: unknown;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (!isWorkerStatus(event)) return;
      status = event;
      onStatus(event);
    });
    const running = {
      child,
      ended: exited.then(async (code) => {
        // Consume final events and diagnostics, even when exit precedes pipe EOF.
        await Promise.all(
          [child.stdout, child.stderr].map(
            (stream) =>
              new Promise<void>((resolve) => {
                if (stream.destroyed || stream.readableEnded) return resolve();
                const timer = setTimeout(() => {
                  stream.destroy();
                  resolve();
                }, 100);
                stream.once("close", () => {
                  clearTimeout(timer);
                  resolve();
                });
              }),
          ),
        );
        lines.close();
        if (code !== 0)
          failure ??= new Error(stderr.trim() || `Worker exited with ${code}`);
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
