import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test } from "bun:test";

import { GpuUnavailable } from "./accelerator";
import { Runtime } from "./runtime";

const manifest = {
  id: "ab12",
  filename: "seedctl-1.0.0-py3-none-any.whl",
  digest: "wheel",
  hostProtocol: 1,
  python: "3.13.14",
  requirements: "pillow==12.3.0\n",
};
const SHIPPED = { id: manifest.id, manifest };
const download = async () => new TextEncoder().encode("a wheel");
const { signal } = new AbortController();

/** A stand-in for `uv` that records how it was called, then exits with `code`. */
async function recordingUv(
  directory: string,
  code: number,
  hostProtocol = 1,
): Promise<string> {
  const uv = path.join(directory, "uv");
  await writeFile(
    uv,
    `#!/bin/sh
set -eu
printf '%s\\n' "$@" > "${directory}/arguments"
echo "$UV_TOOL_BIN_DIR" > "${directory}/bin-dir"
test -f requirements.txt
mkdir -p "$UV_TOOL_BIN_DIR" "$UV_TOOL_DIR/seedctl/Scripts"
cat > "$UV_TOOL_BIN_DIR/seedctl" <<'SCRIPT'
#!/bin/sh
echo '{"hostProtocol":${hostProtocol}}'
echo 'runtime diagnostic' >&2
SCRIPT
cat > "$UV_TOOL_DIR/seedctl/Scripts/python.exe" <<'SCRIPT'
#!/bin/sh
echo "$2" >> "${directory}/verification"
cat "${directory}/device.json"
SCRIPT
chmod +x "$UV_TOOL_BIN_DIR/seedctl" "$UV_TOOL_DIR/seedctl/Scripts/python.exe"
echo "no such package" >&2
exit ${code}
`,
  );
  await chmod(uv, 0o755);
  return uv;
}

test("installing records the package once uv has installed it", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "SeedBuddy runtime "));
  const root = path.join(directory, "runtime");
  const runtime = new Runtime(root, await recordingUv(directory, 0));

  expect(await runtime.installed()).toBeNull();
  await runtime.prepare(SHIPPED, download, signal);

  expect(await runtime.installed()).toBe("ab12");
  const platformRoot = path.join(root, `${process.platform}-${process.arch}`);
  expect(runtime.seedctl).toBe(
    path.join(platformRoot, "releases", SHIPPED.id, "bin", "seedctl"),
  );
  expect(await readFile(path.join(directory, "bin-dir"), "utf8")).toBe(
    `${path.join(platformRoot, "releases", SHIPPED.id, "bin")}\n`,
  );
  const saved = path.join(
    platformRoot,
    "releases",
    SHIPPED.id,
    manifest.filename,
  );
  expect(await readFile(saved, "utf8")).toBe("a wheel");
  const args = (
    await readFile(path.join(directory, "arguments"), "utf8")
  ).split("\n");
  expect(args[args.indexOf("--constraint") + 1]).toBe("requirements.txt");
  expect(args).toContain(`seedctl[yolo] @ ${pathToFileURL(saved).href}`);
});

test.each([
  { code: 2, hostProtocol: 1, error: "no such package" },
  {
    code: 0,
    hostProtocol: 2,
    error: "does not implement the declared host protocol",
  },
])(
  "an invalid candidate leaves the previous runtime active and runnable: $error",
  async ({ code, hostProtocol, error }) => {
    const directory = await mkdtemp(path.join(tmpdir(), "seedbuddy-runtime-"));
    const root = path.join(directory, "runtime");
    await new Runtime(root, await recordingUv(directory, 0)).prepare(
      SHIPPED,
      download,
      signal,
    );
    const runtime = new Runtime(
      root,
      await recordingUv(directory, code, hostProtocol),
    );

    await expect(
      runtime.prepare({ ...SHIPPED, id: "cd34" }, download, signal),
    ).rejects.toThrow(error);
    expect(await runtime.installed()).toBe(SHIPPED.id);
    expect(await Bun.file(runtime.seedctl).exists()).toBe(true);
  },
);

test("a Windows GPU candidate must execute CUDA before replacing the active CPU runtime", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "seedbuddy-gpu-"));
  const uv = await recordingUv(directory, 0);
  const runtime = new Runtime(path.join(directory, "runtime"), uv);
  await runtime.prepare(SHIPPED, download, signal);
  const original = runtime.seedctl;
  const target = {
    ...SHIPPED,
    id: `${SHIPPED.id}-cu130`,
    windows: { backend: "cu130" as const },
  };
  const response = path.join(directory, "device.json");
  await writeFile(
    response,
    JSON.stringify({ error: "No executable CUDA kernel" }),
  );
  await expect(
    runtime.prepare(target, download, signal),
  ).rejects.toBeInstanceOf(GpuUnavailable);
  expect(await runtime.installed()).toBe(SHIPPED.id);
  expect(runtime.seedctl).toBe(original);
  const args = (
    await readFile(path.join(directory, "arguments"), "utf8")
  ).split("\n");
  expect(args[args.indexOf("--torch-backend") + 1]).toBe("cu130");
});

test("a launch verifies its device once and an installed runtime skips the download", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "SeedBuddy GPU "));
  const runtime = new Runtime(
    path.join(directory, "runtime"),
    await recordingUv(directory, 0),
  );
  const target = {
    ...SHIPPED,
    id: `${SHIPPED.id}-cu130`,
    windows: { backend: "cu130" as const },
  };
  const response = path.join(directory, "device.json");
  for (const id of ["cuda:1", "cuda:0"]) {
    const device = { id, name: "NVIDIA GPU" };
    await writeFile(response, JSON.stringify(device));
    const content =
      id === "cuda:1"
        ? download
        : async () => {
            throw new Error("Active package downloaded again");
          };
    expect(await runtime.prepare(target, content, signal)).toEqual(device);
  }
  expect(await readFile(path.join(directory, "verification"), "utf8")).toBe(
    "verify-cuda\nverify-cuda\n",
  );
});
