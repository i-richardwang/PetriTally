import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";

import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  powerSaveBlocker,
  session,
  shell,
  Tray,
} from "electron";

import { bindTrainingDevice, resolveRuntimePackage } from "./accelerator";
import { messages } from "./messages";
import { destination, opensInBrowser } from "./navigation";
import { finishBeforeQuit } from "./quit";
import { newerRelease, type Release } from "./release";
import { resource } from "./resources";
import { Runtime } from "./runtime";
import { Serial } from "./serial";
import { readSettings, type Settings, writeSettings } from "./settings";
import { type Phase, Supervisor } from "./supervisor";
import {
  answers,
  describePackage,
  downloadPackage,
  enroll,
  type Fetch,
  parseServer,
} from "./workbench";
import { HostedWorker, workerNameFor } from "./worker";

const UPDATE_CHECK_MS = 15 * 60_000;
const RELEASE_CHECK_MS = 24 * 60 * 60_000;
// Chromium ERR_ABORTED: navigation was superseded by another load, not a failure.
const ERR_ABORTED = -3;
const PERMITTED = new Set(["clipboard-sanitized-write"]);

const connectPage = path.join(import.meta.dirname, "connect.html");
const data = app.getPath("userData");
const settingsFile = path.join(data, "settings.json");
const failureFile = path.join(data, "failure.log");
const uv = resource(process.platform === "win32" ? "uv.exe" : "uv");
const text = messages(app.getLocale());
const sessionFetch: Fetch = (url, init) =>
  session.defaultSession.fetch(url, init);

const newWorkerName = () =>
  workerNameFor(hostname(), randomBytes(2).toString("hex"));

let settings = await readSettings(settingsFile, () => ({
  server: null,
  workerName: newWorkerName(),
  enrolled: false,
  serving: true,
}));
let supervisor: Supervisor | null = null;
let window: BrowserWindow | null = null;
let awake: number | null = null;
let release: Release | null = null;
const writes = new Serial();
const connections = new Serial();
let acceptingConnections = true;

function record(detail: string): void {
  writeFile(failureFile, `${new Date().toISOString()}\n${detail}\n`).catch(
    () => {},
  );
}

function save(change: Partial<Settings>): Promise<void> {
  settings = { ...settings, ...change };
  const changed = settings;
  return writes
    .run(() => writeSettings(settingsFile, changed))
    .catch((error: Error) =>
      record(`The settings could not be saved: ${error.message}`),
    );
}

const tray = new Tray(
  process.platform === "win32"
    ? nativeImage
        .createFromPath(path.join(import.meta.dirname, "icon.png"))
        .resize({ width: 32 })
    : nativeImage.createFromPath(
        path.join(import.meta.dirname, "trayTemplate.png"),
      ),
);

function showMenu(): void {
  const offered = release;
  const phase = supervisor?.phase;
  const status = phase ? text.phase(phase) : text.noWorkbench;
  const device =
    phase?.kind === "running" || phase?.kind === "training"
      ? phase.device
      : null;
  tray.setToolTip(status);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: status, enabled: false },
      ...(device ? [{ label: text.device(device), enabled: false }] : []),
      { type: "separator" },
      {
        label: text.serve,
        type: "checkbox",
        checked: settings.serving,
        enabled: supervisor !== null,
        click: ({ checked }) => void supervisor?.setServing(checked),
      },
      { type: "separator" },
      { label: text.open, click: showWindow },
      {
        label: text.changeWorkbench,
        enabled: settings.server !== null,
        click: () => void changeWorkbench(),
      },
      { type: "separator" },
      ...(offered === null
        ? []
        : [
            {
              label: text.download(offered.version),
              click: () => void shell.openExternal(offered.page),
            },
          ]),
      { label: text.quit, role: "quit" },
    ]),
  );
}

async function offerRelease(): Promise<void> {
  const newer = await newerRelease(sessionFetch, app.getVersion());
  if (newer === null) return;
  release = newer;
  showMenu();
}

function keepAwake(training: boolean): void {
  if (training && awake === null)
    awake = powerSaveBlocker.start("prevent-app-suspension");
  if (!training && awake !== null) {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
}

function shown(phase: Phase): void {
  keepAwake(phase.kind === "training");
  showMenu();
  if (phase.kind === "failed") record(phase.detail);
}

function serve(): void {
  const { server, ...serving } = settings;
  if (server === null) {
    showMenu();
    return;
  }
  const runtime = new Runtime(path.join(data, "runtime"), uv);
  const home = path.join(data, "worker");
  const worker = new HostedWorker(() => runtime.seedctl, home);
  supervisor = new Supervisor(
    {
      describe: async (signal) => {
        const shipped = await describePackage(sessionFetch, server, signal);
        return shipped && resolveRuntimePackage(shipped, signal);
      },
      prepareRuntime: (shipped, onInstall, signal) =>
        runtime.prepare(
          shipped,
          () => {
            onInstall();
            return downloadPackage(
              sessionFetch,
              server,
              shipped.manifest,
              signal,
            );
          },
          signal,
        ),
      bindDevice: (name, device, signal) =>
        bindTrainingDevice(runtime.directory, home, name, device, signal),
      enroll: (name, signal) => enroll(sessionFetch, server, name, signal),
      configure: (name, token, device, signal) =>
        worker.configure(name, server, token, device?.id ?? "mps", signal),
      start: (name, onStatus, onExit) => worker.start(name, onStatus, onExit),
      stop: () => worker.stop(),
      drain: () => worker.drain(),
      newWorkerName,
      save,
      later: (ms, task) => {
        const timer = setTimeout(task, ms);
        return () => clearTimeout(timer);
      },
    },
    serving,
    shown,
  );
  shown(supervisor.phase);
  void supervisor.reconcile();
}

function connect(server: string | null): Promise<void> {
  return connections.run(async () => {
    if (!acceptingConnections || server === settings.server) return;
    const leaving = supervisor;
    await leaving?.close();
    supervisor = null;
    keepAwake(false);
    showMenu();
    await save({ server, enrolled: false });
    serve();
  });
}

async function tryAddress(typed: string): Promise<void> {
  const server = parseServer(typed);
  if (server !== null && (await answers(sessionFetch, server))) {
    await connect(server);
    await showWorkbench();
  } else await askForWorkbench(typed);
}

async function changeWorkbench(): Promise<void> {
  if (await askForWorkbench()) await connect(null);
}

// Returns false if unload was canceled (e.g., unsaved work) or navigation was superseded.
function askForWorkbench(tried?: string): Promise<boolean> {
  return frontWindow()
    .loadFile(connectPage, {
      query: {
        lang: text.lang,
        heading: text.connectHeading,
        hint: text.connectHint,
        connect: text.connect,
        ...(tried && { server: tried, refused: text.refused(tried) }),
      },
    })
    .then(
      () => true,
      () => false,
    );
}

async function showWorkbench(): Promise<void> {
  if (settings.server === null) await askForWorkbench();
  // Load failures are handled by the did-fail-load listener.
  else
    await frontWindow()
      .loadURL(settings.server)
      .catch(() => {});
}

function frontWindow(): BrowserWindow {
  if (window !== null) {
    window.show();
    window.focus();
    return window;
  }
  const opened = new BrowserWindow({
    width: 1280,
    height: 860,
    title: app.name,
    webPreferences: { sandbox: true },
  });
  const { webContents } = opened;
  webContents.setWindowOpenHandler(({ url }) => {
    if (opensInBrowser(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  const stay = (event: {
    url: string;
    isMainFrame: boolean;
    preventDefault(): void;
  }) => {
    if (!event.isMainFrame) return;
    const to = destination(event.url, settings.server, connectPage);
    if (to.kind === "workbench") return;
    event.preventDefault();
    if (to.kind === "address") void tryAddress(to.typed);
    if (to.kind === "browser") void shell.openExternal(to.url);
  };
  webContents.on("will-navigate", stay);
  webContents.on("will-redirect", stay);
  // Calling preventDefault() overrides the page's beforeunload block and allows navigation.
  webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(opened, {
      type: "question",
      message: text.leaveHeading,
      detail: text.leaveDetail,
      buttons: [text.leave, text.stay],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) event.preventDefault();
  });
  webContents.on("did-fail-load", (_event, code, _reason, _url, mainFrame) => {
    if (mainFrame && code !== ERR_ABORTED && settings.server !== null)
      void askForWorkbench(settings.server);
  });
  const navigated = () => supervisor?.navigated();
  webContents.on("did-navigate", navigated);
  webContents.on("did-navigate-in-page", navigated);
  opened.on("closed", () => {
    window = null;
  });
  window = opened;
  return opened;
}

function showWindow(): void {
  if (window === null) void showWorkbench();
  else frontWindow();
}

session.defaultSession.setPermissionRequestHandler(
  (_contents, permission, grant) => grant(PERMITTED.has(permission)),
);
session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
  PERMITTED.has(permission),
);
Menu.setApplicationMenu(
  Menu.buildFromTemplate([
    { role: "appMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ]),
);
// Keep running in the tray when all windows close.
app.on("window-all-closed", () => {});
app.on("activate", showWindow);
app.on("second-instance", showWindow);
finishBeforeQuit(
  app,
  () => {
    acceptingConnections = false;
    return connections.run(async () => {
      await supervisor?.close();
      await writes.run(async () => {});
    });
  },
  (error) => {
    acceptingConnections = true;
    const detail = error instanceof Error ? error.message : String(error);
    record(detail);
    dialog.showErrorBox(app.getName(), detail);
  },
);
setInterval(() => void supervisor?.update(), UPDATE_CHECK_MS);
setInterval(() => void offerRelease(), RELEASE_CHECK_MS);

serve();
void offerRelease();
await showWorkbench();
