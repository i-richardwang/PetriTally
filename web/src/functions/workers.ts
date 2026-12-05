import { createServerFn } from "@tanstack/react-start";

import { isAdmin } from "../domain/auth/schema";
import {
  workerEnrollmentRequestSchema,
  workerRefSchema,
} from "../domain/workers/schema";
import {
  workbenchStatus,
  workerPresenceDetail,
} from "../server/queries/public";
import {
  enrollWorker,
  removePersonalWorker,
  removeWorker as removeWorkerService,
  shippedWorkerPackage,
} from "../server/workers/public";
import { requireAccount, requireAdministrator } from "./access";

export const getWorkers = createServerFn({ method: "GET" }).handler(async () =>
  workerPresenceDetail(await requireAccount()),
);

export const getWorkerPackagePath = createServerFn({ method: "GET" }).handler(
  async () => {
    const shipped = await shippedWorkerPackage();
    return shipped ? `/worker-package/${shipped.filename}` : null;
  },
);

export const createWorker = createServerFn({ method: "POST" })
  .validator(workerEnrollmentRequestSchema)
  .handler(async ({ data }) => {
    if (data.personal)
      return enrollWorker(data.workerId, (await requireAccount()).id);
    await requireAdministrator();
    return enrollWorker(data.workerId, null);
  });

export const removeWorker = createServerFn({ method: "POST" })
  .validator(workerRefSchema)
  .handler(async ({ data }) => {
    const user = await requireAccount();
    await (isAdmin(user)
      ? removeWorkerService(data.workerId)
      : removePersonalWorker(user.id, data.workerId));
  });
export const getWorkbenchStatus = createServerFn({ method: "GET" }).handler(
  async () => workbenchStatus((await requireAccount()).id),
);
