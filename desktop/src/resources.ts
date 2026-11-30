import path from "node:path";

/** Native files sit outside app.asar; dev and tests share desktop/resources. */
export function resource(name: string): string {
  const directory =
    process.versions.electron && !process.defaultApp
      ? process.resourcesPath
      : path.join(import.meta.dirname, "..", "resources");
  return path.join(directory, name);
}
