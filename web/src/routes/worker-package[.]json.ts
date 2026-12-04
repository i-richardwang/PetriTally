import { createFileRoute } from "@tanstack/react-router";

import { workerPackageDescription } from "../server/transport/http/worker-package";
import { shippedWorkerPackage } from "../server/workers/public";

export const Route = createFileRoute("/worker-package.json")({
  server: {
    handlers: {
      GET: async () => workerPackageDescription(await shippedWorkerPackage()),
    },
  },
});
