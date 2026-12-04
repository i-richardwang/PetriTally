import { pathToFileURL } from "node:url";

export type Destination =
  | { kind: "workbench" }
  | { kind: "address"; typed: string }
  | { kind: "browser"; url: string }
  | { kind: "nowhere" };

export function opensInBrowser(url: string): boolean {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "http:" || protocol === "https:";
}

export function destination(
  target: string,
  server: string | null,
  connectPage: string,
): Destination {
  const url = URL.parse(target);
  if (url === null) return { kind: "nowhere" };
  if (opensInBrowser(target))
    return url.origin === server
      ? { kind: "workbench" }
      : { kind: "browser", url: target };
  const typed = url.searchParams.get("server");
  return url.protocol === "file:" &&
    url.host === "" &&
    url.pathname === pathToFileURL(connectPage).pathname &&
    typed !== null
    ? { kind: "address", typed }
    : { kind: "nowhere" };
}
