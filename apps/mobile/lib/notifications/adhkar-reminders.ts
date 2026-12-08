import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import type { Role } from "../auth";
import { getCalcMethod } from "../prayer/calc-method";
import { trpc } from "../trpc";
import { ADHKAR_DAYS_AHEAD, ADHKAR_REMINDER_PREFIX, calendarToTimings, planAdhkarReminders, type DayTimings } from "./adhkar-plan";

/** Re-plan at most this often while the app keeps coming to the foreground. */
const REPLAN_EVERY_MS = 6 * 60 * 60 * 1000;

async function cancelAdhkarReminders() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled
    .filter((n) => n.identifier.startsWith(ADHKAR_REMINDER_PREFIX))
    .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
}

/** Prayer times for the coming days, only when location was already granted (never prompts here). */
async function upcomingTimings(): Promise<DayTimings[] | null> {
  const permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted) return null;
  const last = await Location.getLastKnownPositionAsync();
  if (!last) return null;
  const { latitude, longitude } = last.coords;
  let countryCode: string | null = null;
  try {
    const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=ar`);
    countryCode = ((await res.json()) as { countryCode?: string }).countryCode ?? null;
  } catch { /* the fallback method is fine */ }
  const { method } = getCalcMethod(countryCode);
  const now = new Date();
  const months = [{ y: now.getFullYear(), m: now.getMonth() + 1 }];
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ADHKAR_DAYS_AHEAD);
  if (end.getMonth() !== now.getMonth()) months.push({ y: end.getFullYear(), m: end.getMonth() + 1 });
  const all: DayTimings[] = [];
  for (const { y, m } of months) {
    const res = await fetch(`https://api.aladhan.com/v1/calendar/${y}/${m}?latitude=${latitude}&longitude=${longitude}&method=${method}`);
    if (!res.ok) return all.length ? all : null;
    all.push(...calendarToTimings(((await res.json()) as { data?: unknown }).data));
  }
  return all;
}

async function scheduleAdhkarReminders() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "إشعارات تبيان",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      vibrationPattern: [0, 200, 120, 200],
    });
  }
  let timings: DayTimings[] | null = null;
  try { timings = await upcomingTimings(); } catch { timings = null; }
  const plan = planAdhkarReminders(timings, new Date());
  await cancelAdhkarReminders();
  for (const item of plan) {
    await Notifications.scheduleNotificationAsync({
      identifier: item.id,
      content: { title: item.title, body: item.body, sound: "default", data: { url: item.url } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: item.at, channelId: "default" },
    });
  }
}

/**
 * Morning/evening adhkar reminders, scheduled on the phone itself from the student's prayer
 * times (Fajr/Asr + 30 min; 06:30/16:30 when the location isn't available). Follows the
 * «أذكار الصباح والمساء» and push settings; turning either off cancels what was scheduled.
 */
export function useAdhkarReminders(token: string | null, role: Role | null) {
  const active = Boolean(token) && role === "student" && Platform.OS !== "web";
  const settings = trpc.notifications.getSettings.useQuery(undefined, { enabled: active, retry: false, staleTime: 5 * 60 * 1000 });
  const wanted = active && settings.data ? Boolean(settings.data.adhkarReminders && settings.data.pushEnabled) : null;
  const lastPlan = useRef(0);
  const running = useRef(false);

  useEffect(() => {
    if (Platform.OS === "web") return;
    // Signed out, another role, or the setting turned off: nothing of ours stays scheduled.
    if (!active || wanted === false) {
      lastPlan.current = 0;
      void cancelAdhkarReminders().catch(() => undefined);
      return;
    }
    if (wanted !== true) return;
    const run = (force: boolean) => {
      if (running.current || (!force && Date.now() - lastPlan.current < REPLAN_EVERY_MS)) return;
      running.current = true;
      void (async () => {
        try {
          const permission = await Notifications.getPermissionsAsync();
          if (!permission.granted) return;
          await scheduleAdhkarReminders();
          lastPlan.current = Date.now();
        } catch {
          // Offline or the scheduler refused: try again on the next foreground.
        } finally {
          running.current = false;
        }
      })();
    };
    run(true);
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") run(false); });
    return () => sub.remove();
  }, [active, wanted]);
}
