import { createContext, useContext } from "react";

/**
 * A build that is the Mushaf and nothing else (the trial site): set VITE_MUSHAF_ONLY=1
 * when building. Unset, as in production, the whole platform is there and nothing changes.
 */
export const MUSHAF_ONLY = import.meta.env.VITE_MUSHAF_ONLY === "1";

/** Where an account goes after signing in. */
export function homeFor(role: string, mushafOnly = MUSHAF_ONLY): string {
  if (mushafOnly) return "/mushaf";
  return role === "teacher" ? "/teacher" : role === "admin" ? "/admin" : "/student/home";
}

/** Opens sign-in over the Mushaf; null where the page has no sign-in of its own. */
export const MushafSignInContext = createContext<(() => void) | null>(null);
export const useMushafSignIn = () => useContext(MushafSignInContext);
