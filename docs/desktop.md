# Desktop app

The desktop app (`desktop/`) is the [SeedBuddy](../README.md) workbench in a window of its own, on Apple Silicon Macs and Windows x64 PCs. While the app is open, the computer can serve as a personal Worker for the connected workbench.

## Install

Choose the installer for your computer from the [SeedBuddy releases](https://github.com/i-richardwang/SeedBuddy/releases).

- **Windows x64 (Intel or AMD)**. Download the file ending in `-win-x64-setup.exe` and run it under your Windows account. Open SeedBuddy from the Start menu, enter your workbench address and sign in. The installer is unsigned and Windows may display an unknown-publisher prompt.
- **macOS (Apple Silicon)**. Open the `.dmg` and drag SeedBuddy to Applications. On first launch, if macOS asks to verify the developer, choose Done, open System Settings → Privacy & Security, and choose Open Anyway beside SeedBuddy.

The app offers new desktop releases through its tray menu. Install the new version over the existing one. The app installs the Worker runtime supplied by your workbench on first use and updates it as described below.

### Training hardware

On Windows, connect to the workbench and wait for the Worker to finish preparing. The notification area menu shows the training device while the Worker is serving. On a laptop with Intel graphics and a supported NVIDIA GPU, the Worker uses the NVIDIA GPU. If the computer can train only on CPU, the menu indicates when an NVIDIA driver update could enable GPU training. Apple Silicon Workers use Metal (MPS).

During the first GPU runtime download, the workbench may show the existing Worker as offline. Keep the desktop app open. The same Worker appears online when the workbench receives its first heartbeat.

The Windows hardware probe checks the CUDA driver and each visible GPU’s compute capability. It also detects NVIDIA display adapters when the driver cannot enumerate them. The desktop selects a compatible build of PyTorch. For a CUDA runtime, the desktop verifies the selected GPU with a forward and backward computation and assigns that device to the Worker. A new Worker receives the device at enrollment. An enrolled Worker retains its token and settings when its device changes. A failed CUDA check keeps the Worker offline and reports the error in the menu.

## What it does

On first launch the app asks for the address of a workbench and opens it once a workbench answers there; an address that leads on to another site is not taken for one. The window shows that workbench and nothing else: a link or a redirect to another site opens in the browser, a file dropped on the window opens nowhere, and a page may copy text to the clipboard but is granted no other permission. A page with unsaved work asks before the window leaves it, as a browser does.

While the app runs, the computer serves the workbench it is connected to as a [personal Worker](seedctl.md#workers) of the account that signed in. It detects for everyone and trains only the runs its owner sends it by name. Nobody enrolls it by hand, installs anything or copies a token: signing in is enough.

The macOS menu bar item or Windows notification area icon says what the computer is doing as a Worker, in the system's language, and holds the controls. Use this computer as a Worker turns serving off and on. Change workbench leaves the workbench for another: the Worker process is stopped at once, during a training run too, and the enrollment is given up, so the Worker stays listed on the workbench it left, offline, until someone removes it there. Closing the window leaves the app serving in the background; quitting asks the Worker process to finish. A training run keeps the computer from idle sleep until it ends.

The computer stays the Worker of the account that enrolled it, whoever signs in to the window later. Removing the Worker on the workbench's Workers page stops it and turns serving off; turning serving on again enrolls the computer for the account signed in then. Suspending the account stops it until the account is reinstated.

Connecting to a workbench trusts it: the app installs and runs the Python package that workbench ships. Connect to a workbench you would set a Worker up for, over https unless it runs on this computer or a network you trust.

## How it serves

`supervisor.ts` decides, and the other modules each do one thing it asks for:

1. **Runtime selection and installation.** `workbench.ts` reads the [Worker package manifest](seedctl.md#install) at `GET /worker-package.json`. It checks the host protocol and verifies the wheel digest on download. `accelerator.ts` combines the manifest identity with the Windows backend. Its compatibility table describes the CUDA builds available for the workbench’s pinned PyTorch version. `runtime.ts` uses the bundled [uv](https://docs.astral.sh/uv/), the declared Python version and dependency constraints to install each environment at its final platform-specific path. uv honors the user’s package indexes and mirrors. Only a candidate that passes the host and device checks becomes active. Every 15 minutes the supervisor compares the available runtime with the one the Worker is running. When they differ, it asks the Worker to finish its current task and exit before switching. The user can still quit or turn off serving during this wait.
2. **Enrollment** (`workbench.ts`). `POST /api/personal-workers` enrolls the computer under a name made of its host name and a random suffix, as the account whose session the window holds. With nobody signed in the app waits for a sign-in and tries again when the window navigates. A name another Worker holds is given up for a new one.
3. **The Worker process** (`worker.ts`). `seedctl worker setup --no-service` saves the profile, the token piped on standard input, and `seedctl worker run --hosted` runs it as the app's child under a `SEEDBUDDY_HOME` in the app's data folder; no LaunchAgent is involved. The app reads the state the process records in its profile's `status.json`, and how it ended on its own decides what follows: a Worker removed in the workbench stays out, a suspended account's Worker is tried again in five minutes, and any other end is shown and tried again in half a minute—which also installs the package of a workbench that now speaks another protocol revision. The process is [hosted](seedctl.md#workers): the app stops it by closing its standard input, so a process the app left behind, by being killed or by quitting while the process was finishing, ends on its own, and the next one waits for it.

The supervisor reaches all of this through ports, so its decisions are tested without a workbench, a runtime or a process; `app.ts` supplies them, with the window and the menu bar item, and `navigation.ts` decides where a navigation of the window leads. It serializes short reconciliation passes rather than waiting for tasks in the queue. Control revisions determine whether an exit can still change the display or request a restart. Credential identity determines whether a revocation still belongs to the saved enrollment: turning serving off preserves that fact, while replacing credentials gives them a new identity. Login navigation queues reconciliation even when an earlier enrollment response is still pending.

Turning serving off, changing workbench and quitting cancel the step under way. Installation and setup commands wait for the child's exit and terminate the command and its descendants on cancellation. macOS uses a process group and Windows uses a Job Object. `quit.ts` defers normal application exit until owned work and settings writes finish; repeated quit requests share that cleanup. A failed cleanup leaves the application open and reports the failure. Workbench changes also retain their current owner until it has stopped.

Python owns execution cleanup. If a Worker has not exited within 40 seconds, stopping reports that cleanup is still in progress and retains the process identity; the app neither starts a replacement nor kills the owner to release its profile lock. A later stop can wait again. Machine-readable stdout and diagnostic stderr are separate: runtime verification parses only stdout. Root `exit` ends the app's process observation, while stderr gets a bounded final drain for diagnostics. Unexpected death of Python itself is outside the cooperative cleanup guarantee described in [Workers](seedctl.md#workers).

The host protocol is separate from the workbench's HTTP Worker protocol and from package version numbers. Protocol 1 uses `drain\n` on stdin to complete admitted work and exit, and `stop\n` or EOF to interrupt and clean up. `status.json` is the display and terminal-result channel, never an admission lock. Every launch receives a unique `SEEDBUDDY_HOST_RUN`; the process records it as `hostRun` alongside its PID in every status. The app checks the run identifier for every status, including terminal states. On macOS it also checks its child's PID. On Windows the child is a console launcher and the status contains the PID of the Python process that launcher started. File timestamps do not establish ownership. A compatible workbench package must declare this protocol in its manifest.

The app's data folder holds `settings.json` (the workbench address, the Worker name, whether the profile is enrolled and whether the computer serves), the runtime under `runtime/`, and the Worker's home under `worker/`, with the profile's `worker.log`. The Worker token lives only in the profile `seedctl` keeps, in the current user's data folder (mode `0600` on macOS). What last kept the computer from serving is shown in the menu, and what last went wrong, that or settings that could not be saved, is kept in full in `failure.log`.

## Development

```bash
cd desktop
bun install --frozen-lockfile
bun run dev
```

On Windows, install LLVM Clang and the Visual Studio C++ Build Tools with a Windows SDK to compile the command and GPU detection helpers. Both are included in the installer.

`bun run dev` prepares the pinned uv for the host, builds the main process into `dist/` and starts Electron. Against a development workbench, [ship a Worker package](development.md#setup) first. Build the installer with `bun run package` on either supported host. The outputs are `release/SeedBuddy-<version>-mac-arm64.dmg` (ad hoc signed) and `release/SeedBuddy-<version>-win-x64-setup.exe`. On an Apple Silicon Mac with Zig installed, `bun run package:win` cross-builds the Windows installer.

`make check-desktop` runs the build, the Prettier check, Biome lint, TypeScript and the tests.

## Release

`version` in `desktop/package.json` is the app's version. To publish it, push the tag `desktop-v<version>` from the commit to release:

```bash
tag="desktop-v$(cd desktop && bun -p 'require("./package.json").version')"
git tag "$tag"
git push origin "$tag"
```

The Desktop package workflow builds each installer on its own OS, verifies the Mac app signature, and checks the installer, first launch and hosted Worker on Windows. Pull requests that change the desktop package or its workflow keep the installers as downloadable build artifacts for a week. A matching version tag publishes both installers together with the notes from `desktop/release-notes.md`.

Running copies learn of the release from GitHub (`release.ts`): at launch and once a day the app reads the repository's releases and offers the latest `desktop-v` one after its own version.
