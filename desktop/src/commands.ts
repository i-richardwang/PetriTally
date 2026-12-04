import { spawn } from "node:child_process";

import { resource } from "./resources";

/**
 * Runs an owned process group to completion. On cancellation, terminates the
 * entire group before rejecting so callers can safely reuse working directories.
 */
export function run(
  command: string,
  args: readonly string[],
  options: {
    cwd?: string;
    env: NodeJS.ProcessEnv;
    input?: string;
    signal?: AbortSignal;
  },
): Promise<{ stdout: string; stderr: string }> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const windows = process.platform === "win32";
    const child = spawn(
      windows ? resource("command-job.exe") : command,
      windows ? [command, ...args] : args,
      {
        cwd: options.cwd,
        env: options.env,
        windowsHide: true,
        detached: !windows,
      },
    );
    let failure: Error | null = null;
    let overdue: ReturnType<typeof setTimeout> | undefined;
    const terminate = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH")
          failure ??= error as Error;
      }
    };
    const abort = () => {
      if (windows) {
        child.kill(); // Closing the helper terminates its Windows Job Object.
        return;
      }
      terminate("SIGTERM");
      overdue = setTimeout(() => terminate("SIGKILL"), 2_000);
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4000);
    });
    child.on("error", (error) => {
      failure = error;
    });
    // Kill surviving process-group descendants when the leader exits.
    if (!windows) child.on("exit", () => terminate("SIGKILL"));
    child.on("close", (code) => {
      clearTimeout(overdue);
      options.signal?.removeEventListener("abort", abort);
      if (options.signal?.aborted) reject(options.signal.reason);
      else if (failure) reject(failure);
      else if (code === 0) resolve({ stdout, stderr });
      else
        reject(
          new Error(
            stderr.trim() || stdout.trim() || `${command} exited with ${code}`,
          ),
        );
    });
    // Ignore EPIPE if the process exits before reading stdin.
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}
