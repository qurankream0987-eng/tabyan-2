import { useCallback, useState, useSyncExternalStore } from "react";
import StudentRegisterFlow from "@/components/app/StudentRegisterFlow";
import { authStore } from "@/lib/auth";
import { MushafSignInContext } from "@/lib/mushaf-only";
import MushafFahd from "@/pages/student/MushafFahd";

/** The whole trial site: the Mushaf, with sign-in over it for the recitation. */
export default function MushafOnly() {
  const [signingIn, setSigningIn] = useState(false);
  // Signing in or out here changes no address, so the page listens for it.
  useSyncExternalStore(authStore.subscribe, () => authStore.token, () => null);
  const signIn = useCallback(() => setSigningIn(true), []);
  return (
    <MushafSignInContext.Provider value={signIn}>
      <main className="max-w-lg mx-auto px-4 pt-5 pb-16"><MushafFahd /></main>
      <StudentRegisterFlow open={signingIn} startMode="choice" onClose={() => setSigningIn(false)} />
    </MushafSignInContext.Provider>
  );
}
