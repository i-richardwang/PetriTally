import { app, dialog } from "electron";

// Defer loading ./app until Electron is ready; top-level evaluation blocks the ready event.
if (app.requestSingleInstanceLock())
  void app
    .whenReady()
    .then(() => import("./app"))
    .catch((error: unknown) => {
      dialog.showErrorBox(
        app.name,
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
      app.exit(1);
    });
else app.exit();
