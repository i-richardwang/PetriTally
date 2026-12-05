import { getGlobalStartContext } from "@tanstack/react-start";

import { isAdmin } from "../domain/auth/schema";

export async function requireAccount() {
  const user = getGlobalStartContext()?.user;
  if (!user) throw new Response("Unauthorized", { status: 401 });
  return user;
}

export async function requireAdministrator() {
  const user = await requireAccount();
  if (!isAdmin(user)) throw new Response("Forbidden", { status: 403 });
  return user;
}
