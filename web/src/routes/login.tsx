import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import {
  carriesAuthorizationRequest,
  returnPath,
} from "../domain/auth/navigation";
import { SignInForm } from "../features/account/SignInForm";
import { m } from "../paraglide/messages";
import { readSession, redirect } from "../server/transport/http/session";
import { documentTitle } from "../ui/documentTitle";

// Redirect signed-in users unless this is an OAuth re-auth request;
// .loose() preserves the OAuth query params needed to resume after sign-in.
export const Route = createFileRoute("/login")({
  validateSearch: z.object({ returnTo: z.string().optional() }).loose(),
  head: () => ({
    meta: [{ title: documentTitle(m.login_heading({ app: m.app_name() })) }],
  }),
  server: {
    handlers: {
      GET: async ({ request, next }) => {
        const { searchParams } = new URL(request.url);
        if (carriesAuthorizationRequest(searchParams)) return next();
        return (await readSession(request.headers))
          ? redirect(returnPath(searchParams.get("returnTo")))
          : next();
      },
    },
  },
  component: LoginPage,
});

function LoginPage() {
  const { returnTo } = Route.useSearch();
  return <SignInForm destination={returnPath(returnTo)} />;
}
