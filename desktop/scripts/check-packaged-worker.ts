/** Exercise the packaged uv and a real seedctl console launcher on the build host. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { forComputer } from "../src/accelerator";
import { Runtime } from "../src/runtime";
import type { WorkerPackage } from "../src/workbench";
import { HostedWorker, type WorkerStatus } from "../src/worker";

const [uv, wheelDir] = process.argv.slice(2);
const manifest = await Bun.file(path.join(wheelDir, "runtime.json")).json();
const shipped: WorkerPackage = { ...manifest, id: manifest.digest };
const home = await mkdtemp(path.join(tmpdir(), "SeedBuddy Worker "));
const runtime = new Runtime(path.join(home, "runtime"), uv);
const worker = new HostedWorker(
  () => runtime.seedctl,
  path.join(home, "worker"),
);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    // Accept setup, then revoke enrollment when the Worker starts serving.
    if (new URL(request.url).pathname === "/api/worker/ready")
      return Response.json({ workerId: "smoke" });
    return new Response(null, { status: 401 });
  },
});
try {
  const wheel = await Bun.file(path.join(wheelDir, shipped.filename)).bytes();
  const signal = AbortSignal.timeout(10 * 60_000);
  const target = await forComputer(shipped, signal);
  const root = path.join(
    home,
    "runtime",
    `${process.platform}-${process.arch}`,
  );
  const previous = path.join(root, "releases", shipped.id);
  if (target.windows) {
    await mkdir(previous, { recursive: true });
    await writeFile(path.join(previous, "legacy"), "previous");
    await writeFile(path.join(root, "active-runtime"), shipped.id);
  }
  await runtime.install(target, wheel, signal);
  assert.equal(await runtime.installed(), target.id);
  if (target.windows)
    assert.equal(
      await readFile(path.join(previous, "legacy"), "utf8"),
      "previous",
    );
  await worker.configure("smoke", server.url.origin, "test-token", signal);
  const label = await runtime.prepareWorker(
    target,
    path.join(home, "worker"),
    "smoke",
    signal,
  );
  if (target.windows) {
    assert.ok(label);
    const config = await readFile(
      path.join(home, "worker/profiles/smoke/config.toml"),
      "utf8",
    );
    assert.match(config, /device = "(cpu|cuda:\d+)"/);
    assert.match(config, /token = "test-token"/);
  }
  const exit = Promise.withResolvers<WorkerStatus | null>();
  worker.start("smoke", () => {}, exit.resolve);
  const deadline = AbortSignal.timeout(60_000);
  deadline.addEventListener("abort", () => exit.reject(deadline.reason), {
    once: true,
  });
  const status = await exit.promise;
  assert.equal(status?.state, "unenrolled", status?.detail);
} finally {
  server.stop(true);
  await worker.stop();
  await rm(home, { recursive: true, force: true });
}
