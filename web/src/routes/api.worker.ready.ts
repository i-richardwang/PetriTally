import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/worker/ready")({
  server: {
    handlers: {
      GET: ({ context }) => Response.json({ workerId: context.workerId }),
    },
  },
});
