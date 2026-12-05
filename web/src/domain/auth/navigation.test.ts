import { expect, test } from "bun:test";

import { loginPath, requestedPath, returnPath } from "./navigation";

test("login navigation preserves only internal workbench destinations", () => {
  const request = new Request(
    "http://example.invalid/models/seeds?tab=samples",
  );
  expect(requestedPath(request)).toBe("/models/seeds?tab=samples");
  expect(loginPath(requestedPath(request))).toBe(
    "/login?returnTo=%2Fmodels%2Fseeds%3Ftab%3Dsamples",
  );
  expect(loginPath("/")).toBe("/login");
  for (const unsafe of [
    "https://example.invalid",
    "//example.invalid",
    "/\\example.invalid",
    "/login",
  ]) {
    expect(returnPath(unsafe)).toBe("/");
  }
});
