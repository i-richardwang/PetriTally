import { createServerFn } from "@tanstack/react-start";

import { requireAccount } from "./access";

export const getSession = createServerFn({ method: "GET" }).handler(
  async () => {
    return { user: await requireAccount() };
  },
);
