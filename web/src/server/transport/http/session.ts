import { redirect as routerRedirect } from "@tanstack/react-router";

import {
  type WorkbenchUser,
  workbenchUserSchema,
} from "../../../domain/auth/schema";
import { auth } from "../../auth/public";

export async function readSession(
  headers: Headers,
): Promise<WorkbenchUser | null> {
  const session = await (await auth()).api.getSession({ headers });
  return session ? workbenchUserSchema.parse(session.user) : null;
}

export function redirect(to: string): Response {
  return routerRedirect({ href: to, statusCode: 303 });
}
