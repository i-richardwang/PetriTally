import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  type RuntimePackage,
  verifyTrainingDevice,
  type WindowsTrainingDevice,
} from "./accelerator";
import { run } from "./commands";
import { HOST_PROTOCOL } from "./workbench";

const entryPoint = process.platform === "win32" ? "seedctl.exe" : "seedctl";

/**
 * The Worker runtime this app keeps for itself: `seedctl` with its own
 * Python, installed by the `uv` the app carries into a folder of the app's,
 * apart from anything else on the computer.
 */
export class Runtime {
  readonly #root: string;
  readonly #uv: string;
  #active: string | null = null;

  constructor(root: string, uv: string) {
    // A runtime identity also includes the native platform it was resolved for.
    this.#root = path.join(root, `${process.platform}-${process.arch}`);
    this.#uv = uv;
  }

  /** The `seedctl` this runtime installs. */
  get seedctl(): string {
    return path.join(this.directory, "bin", entryPoint);
  }

  get directory(): string {
    if (this.#active === null) throw new Error("No Worker runtime is active");
    return path.join(this.#root, "releases", this.#active);
  }

  get #record(): string {
    return path.join(this.#root, "active-runtime");
  }

  /** The complete runtime identity, not just the wheel digest. */
  async installed(): Promise<string | null> {
    const id = await readFile(this.#record, "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    this.#active = id?.trim() || null;
    return this.#active;
  }

  /**
   * Prepares at its final path (venvs cannot move), validates, then atomically
   * switches the launch reference. Failure never mutates the active runtime.
   * The caller has already drained the previous Worker before activating.
   */
  async prepare(
    shipped: RuntimePackage,
    download: () => Promise<Uint8Array>,
    signal: AbortSignal,
  ): Promise<WindowsTrainingDevice | null> {
    const releases = path.join(this.#root, "releases");
    const folder = path.join(releases, shipped.id);
    const file = path.join(folder, shipped.manifest.filename);
    const active = await this.installed();
    signal.throwIfAborted();
    if (active === shipped.id)
      return verifyTrainingDevice(folder, shipped.windows, signal);
    const content = await download();
    signal.throwIfAborted();
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    await writeFile(file, content);
    // uv splits its constraints option on spaces, including spaces in user paths.
    const constraints = "requirements.txt";
    await writeFile(
      path.join(folder, constraints),
      shipped.manifest.requirements,
    );
    const env = {
      ...process.env,
      UV_TOOL_DIR: path.join(folder, "tools"),
      UV_TOOL_BIN_DIR: path.join(folder, "bin"),
      UV_PYTHON_INSTALL_DIR: path.join(this.#root, "python"),
      UV_CACHE_DIR: path.join(this.#root, "cache"),
      UV_PYTHON_PREFERENCE: "only-managed",
      UV_NO_PROGRESS: "1",
    };
    await run(
      this.#uv,
      [
        "tool",
        "install",
        ...(shipped.windows
          ? ["--torch-backend", shipped.windows.backend]
          : []),
        "--python",
        shipped.manifest.python,
        "--constraint",
        constraints,
        `seedctl[yolo] @ ${pathToFileURL(file).href}`,
      ],
      { cwd: folder, env, signal },
    );
    const checked = await run(
      path.join(folder, "bin", entryPoint),
      ["worker", "runtime"],
      { env, signal },
    );
    if (JSON.parse(checked.stdout)?.hostProtocol !== HOST_PROTOCOL)
      throw new Error(
        "The installed Worker does not implement the declared host protocol",
      );
    const device = await verifyTrainingDevice(folder, shipped.windows, signal);
    signal.throwIfAborted();
    await writeFile(`${this.#record}.next`, `${shipped.id}\n`);
    await rename(`${this.#record}.next`, this.#record);
    this.#active = shipped.id;
    // Retain the last good environment; discard only older owned installations.
    for (const id of await readdir(releases)) {
      if (id !== shipped.id && id !== active)
        await rm(path.join(releases, id), { recursive: true, force: true });
    }
    return device;
  }
}
