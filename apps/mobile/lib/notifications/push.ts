import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import type { Role } from "../auth";
import { trpc } from "../trpc";

// A notification that arrives while the app is open still shows as a banner, with its sound.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/** Where tapping a notification leads: its own page when it names one, else the role's notifications. */
export function notificationDestination(role: Role | null, data: Record<string, unknown> | undefined): string {
  const url = typeof data?.url === "string" ? data.url : "";
  if (url.startsWith("/")) return url;
  if (role === "teacher") return "/teacher/notifications";
  if (role === "admin") return "/admin/notifications";
  return "/student/notifications";
}

/**
 * Once signed in, asks for permission (Android 13+ shows the system prompt) and gives the
 * server this phone's Firebase token, so the account's notifications reach it. Signing out
 * removes it on the server. iOS joins once its APNs key is added to Firebase.
 */
export function usePushNotifications(token: string | null, role: Role | null) {
  const router = useRouter();
  const register = trpc.notifications.registerPushDevice.useMutation();
  const registeredFor = useRef<string | null>(null);

  useEffect(() => {
    if (!token || Platform.OS !== "android" || registeredFor.current === token) return;
    let cancelled = false;
    void (async () => {
      try {
        await Notifications.setNotificationChannelAsync("default", {
          name: "إشعارات تبيان",
          importance: Notifications.AndroidImportance.HIGH,
          sound: "default",
          vibrationPattern: [0, 200, 120, 200],
        });
        const current = await Notifications.getPermissionsAsync();
        const permission = current.granted ? current : await Notifications.requestPermissionsAsync();
        if (!permission.granted || cancelled) return;
        const device = await Notifications.getDevicePushTokenAsync();
        if (cancelled || typeof device.data !== "string") return;
        await register.mutateAsync({ token: device.data, platform: "android" });
        registeredFor.current = token;
      } catch {
        // No Google Play services, offline, or permission refused: in-app notifications still work.
      }
    })();
    return () => { cancelled = true; };
    // register is stable enough; re-running on its identity would re-register on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!token) registeredFor.current = null;
  }, [token]);

  // Tapping a notification (app open, in the background, or started by the tap) opens its page.
  const lastResponse = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!token || !lastResponse) return;
    const id = lastResponse.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    router.push(notificationDestination(role, lastResponse.notification.request.content.data) as never);
  }, [lastResponse, token, role, router]);
}
