import { useSyncExternalStore } from "react";

export type ColorScheme = "system" | "light" | "dark";

const KEY = "seedbuddy-color-scheme";
const QUERY = "(prefers-color-scheme: dark)";

/** Inline head script that applies the stored or system color scheme before first paint. */
export const COLOR_SCHEME_SCRIPT = `(()=>{try{const q=matchMedia(${JSON.stringify(QUERY)}),a=()=>{let s=null;try{s=localStorage.getItem(${JSON.stringify(KEY)})}catch(e){}document.documentElement.classList.toggle("dark",s==="dark"||(s!=="light"&&q.matches))};a();q.addEventListener("change",a);addEventListener("storage",a)}catch(e){}})()`;

const listeners = new Set<() => void>();

function read(): ColorScheme {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function setColorScheme(scheme: ColorScheme) {
  try {
    if (scheme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, scheme);
  } catch {
    // Storage unavailable; apply to DOM for the current session only.
  }
  const root = document.documentElement;
  // Disable CSS transitions for one paint frame so all elements switch theme simultaneously.
  root.classList.add("scheme-changing");
  root.classList.toggle(
    "dark",
    scheme === "dark" || (scheme === "system" && matchMedia(QUERY).matches),
  );
  requestAnimationFrame(() =>
    requestAnimationFrame(() => root.classList.remove("scheme-changing")),
  );
  for (const listener of listeners) listener();
}

export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(subscribe, read, () => "system");
}
