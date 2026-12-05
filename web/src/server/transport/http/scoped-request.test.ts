import { expect, test } from "bun:test";

import { issueApiKey } from "../../auth/public";
import { apiKeyHeaders, signInAs } from "../../testing/auth";
import { scopedRequest } from "./scoped-request";

test("image and transfer authorization accepts a browser session or any requested key scope", async () => {
  const { user, headers } = await signInAs("member");
  const key = await issueApiKey(user.id, {
    name: "Experiment",
    scopes: ["experiments"],
    expiresInDays: null,
  });
  const call = (headers: Headers, scopes: ("models" | "experiments")[]) =>
    scopedRequest(
      new Request("http://workbench/api/images", { headers }),
      scopes,
      async (id) => Response.json({ id }),
    );
  expect(await (await call(headers, ["models"])).json()).toEqual({
    id: user.id,
  });
  expect(
    await (
      await call(apiKeyHeaders(key.secret), ["experiments", "models"])
    ).json(),
  ).toEqual({ id: user.id });
  expect((await call(apiKeyHeaders(key.secret), ["models"])).status).toBe(401);
  headers.set("authorization", "Bearer invalid");
  expect((await call(headers, ["models"])).status).toBe(401);
});
