/** Prepare only the native executables that belong in the target package. */
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

const version = "0.11.28";
const platform = process.argv[2] ?? process.platform;
if (platform !== "darwin" && platform !== "win32")
  throw new Error(`Unsupported desktop platform: ${platform}`);

const windows = platform === "win32";
const archive = windows
  ? "uv-x86_64-pc-windows-msvc.zip"
  : "uv-aarch64-apple-darwin.tar.gz";
const digest = windows
  ? "0a23463216d09c6a72ff80ef5dc5a795f07dc1575cb84d24596c2f124a441b7b"
  : "33540eb7c883ab857eff79bd5ac2aa31fe27b595abecb4a9c003a2c998447232";
const member = windows ? "uv.exe" : "uv-aarch64-apple-darwin/uv";
const target = windows ? "resources/uv.exe" : "resources/uv";
const stamp = `${target}.version`;
await mkdir("resources", { recursive: true });
if (
  (await Bun.file(stamp)
    .text()
    .catch(() => "")) !== version ||
  !(await Bun.file(target).exists())
) {
  const response = await fetch(
    `https://github.com/astral-sh/uv/releases/download/${version}/${archive}`,
  );
  if (!response.ok) throw new Error(`uv ${version}: HTTP ${response.status}`);
  const content = new Uint8Array(await response.arrayBuffer());
  if (createHash("sha256").update(content).digest("hex") !== digest)
    throw new Error(`uv ${version}: unexpected digest for ${archive}`);

  const temp = await mkdtemp("resources/staging-");
  try {
    const packed = path.join(temp, archive);
    await writeFile(packed, content);
    // Both supported hosts ship bsdtar, which reads zip as well as tar.gz.
    const tar =
      process.platform === "win32"
        ? path.join(
            process.env.SystemRoot ?? "C:\\Windows",
            "System32",
            "tar.exe",
          )
        : "tar";
    await Bun.$`${tar} -xf ${packed} -C ${temp} ${member}`;
    await rename(path.join(temp, member), target);
    if (!windows) await chmod(target, 0o755);
    await writeFile(stamp, version);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (windows) {
  const compiler =
    process.platform === "win32"
      ? ["clang", "--target=x86_64-pc-windows-msvc"]
      : ["zig", "cc", "-target", "x86_64-windows-gnu"];
  await Bun.$`${compiler} -Os -Wall -Wextra -Werror scripts/command-job.c -o resources/command-job.exe`;
  await Bun.$`${compiler} -Os -Wall -Wextra -Werror scripts/windows-gpu.c -lsetupapi -o resources/windows-gpu.exe`;
  await copyFile("scripts/windows-runtime.py", "resources/windows-runtime.py");
}
