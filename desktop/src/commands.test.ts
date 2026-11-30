import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import { expect, test } from "bun:test";

import { run } from "./commands";

const env = process.env;
const bun = process.execPath;

test("a command that succeeds resolves with what it printed", async () => {
  expect(
    await run(bun, ["-e", "console.log('done'); console.error('warning')"], {
      env,
    }),
  ).toEqual({ stdout: "done\n", stderr: "warning\n" });
});

test("a command reads the input it is handed", async () => {
  const result = await run(
    bun,
    ["-e", "process.stdout.write(await Bun.stdin.text())"],
    {
      env,
      input: "token\n",
    },
  );
  expect(result.stdout).toBe("token\n");
});

test("a command that fails rejects with what it printed", async () => {
  await expect(
    run(bun, ["-e", "console.error('no such package'); process.exit(2)"], {
      env,
    }),
  ).rejects.toThrow("no such package");
});

test("a command that prints nothing fails by its exit code", async () => {
  await expect(run(bun, ["-e", "process.exit(3)"], { env })).rejects.toThrow(
    `${bun} exited with 3`,
  );
});

test("a command that cannot start rejects", async () => {
  await expect(
    run("seedbuddy-command-that-does-not-exist", [], { env }),
  ).rejects.toThrow();
});

test("a command whose signal aborts is ended", async () => {
  const abort = new AbortController();
  const running = run(bun, ["-e", "setInterval(() => {}, 30000)"], {
    env,
    signal: abort.signal,
  });

  abort.abort();

  await expect(running).rejects.toThrow("aborted");
});

test.each(["abort", "exit"])(
  "a command's descendants end on %s",
  async (reason) => {
    const directory = await mkdtemp(path.join(tmpdir(), "seedbuddy cancel "));
    const pidFile = path.join(directory, "pid");
    const abort = new AbortController();
    // The descendant ignores TERM and keeps the command's output pipes open.
    const descendant = `
      process.on("SIGTERM", () => {});
      const file = process.argv[1];
      await Bun.write(file + ".next", String(process.pid));
      require("node:fs").renameSync(file + ".next", file);
      setInterval(() => {}, 30000);
    `;
    const command = `
    const child = Bun.spawn([process.execPath, "-e", ${JSON.stringify(descendant)}, process.argv[1]], {
      stdout: "inherit", stderr: "inherit",
    });
    while (!(await Bun.file(process.argv[1]).exists())) await Bun.sleep(10);
    process.on("SIGTERM", () => {});
    if (process.argv[2] === "exit") process.exit(0);
    await child.exited;
  `;
    const running = run(bun, ["-e", command, pidFile, reason], {
      env,
      signal: abort.signal,
    });
    try {
      for (let attempt = 0; !(await Bun.file(pidFile).exists()); attempt++) {
        if (attempt === 250) throw new Error("Descendant did not start");
        await wait(10);
      }
      const pid = Number(await readFile(pidFile, "utf8"));
      if (reason === "abort") {
        abort.abort();
        await expect(running).rejects.toThrow("aborted");
      } else {
        await running;
      }
      // Unix may briefly retain the orphan's PID until init reaps it.
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          process.kill(pid, 0);
        } catch {
          return;
        }
        await wait(10);
      }
      throw new Error(`Descendant ${pid} survived command ${reason}`);
    } finally {
      abort.abort();
      await running.catch(() => {});
      await rm(directory, { recursive: true });
    }
  },
);
