import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const loginSource = readFileSync(new URL("../app/(auth)/login.tsx", import.meta.url), "utf8");
const registerSource = readFileSync(new URL("../app/(auth)/register.tsx", import.meta.url), "utf8");
const authScreens = `${loginSource}\n${registerSource}`;
const mobilePackage = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  dependencies: Record<string, string>;
};

describe("Native authentication providers", () => {
  it("uses server-verified Google and Apple sign-in: no AuthSession or Clerk", () => {
    expect(authScreens).not.toMatch(/authsession|clerk|promptasync/i);
    // Google opens in the system browser; the server exchanges the code and returns a session or a ticket.
    expect(authScreens).toContain("openGoogleSignIn");
    expect(readFileSync(new URL("../lib/account/google-sign-in.ts", import.meta.url), "utf8")).toContain('response_type: "code"');
    // Apple's identity token is sent to the server. The session token comes back from appleContinue.
    expect(authScreens).toContain("appleContinue");
    expect(authScreens).toContain("openAppleSignIn");
    expect(readFileSync(new URL("../lib/account/apple-sign-in.ts", import.meta.url), "utf8")).toContain("identityToken");
  });

  it("does not include the Native Google auth module or its AuthSession dependency", () => {
    expect(existsSync(new URL("../lib/google-auth.tsx", import.meta.url))).toBe(false);
    expect(mobilePackage.dependencies["expo-auth-session"]).toBeUndefined();
  });

  it("keeps Tabyan password authentication for students and other roles", () => {
    expect(loginSource).toContain("studentPasswordLogin");
    expect(loginSource).toContain("passwordLogin");
    expect(loginSource).toContain("resolveNativeLoginMethod");
    expect(registerSource).toContain("completeProfile");
    expect(registerSource).toContain("phone:");
  });
});
