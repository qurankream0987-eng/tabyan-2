import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library";

/**
 * Saves a video that is already on the device (e.g. a downloaded placement video) to the
 * phone's gallery: DCIM on Android, Photos on iOS. Every copy is native, so long videos do
 * not have to pass through memory. Asks only for "add" access. Returns false when the
 * person declines it.
 */
export async function saveLocalFileToDevice(localUri: string, baseName: string): Promise<boolean> {
  // On Android 13+ a write-only save needs no runtime permission; older versions ask for storage.
  const permission = await MediaLibrary.requestPermissionsAsync(true, Platform.OS === "android" ? [] : undefined);
  if (!permission.granted) return false;
  // The gallery keeps the file's name, so save a copy named for the person, not the cache.
  const extension = (/\.([a-z0-9]{2,4})$/i.exec(localUri)?.[1] ?? "mp4").toLowerCase();
  const named = FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}${baseName}.${extension}` : null;
  if (!named) {
    await MediaLibrary.saveToLibraryAsync(localUri);
    return true;
  }
  await FileSystem.deleteAsync(named, { idempotent: true });
  await FileSystem.copyAsync({ from: localUri, to: named });
  try {
    await MediaLibrary.saveToLibraryAsync(named);
  } finally {
    await FileSystem.deleteAsync(named, { idempotent: true }).catch(() => undefined);
  }
  return true;
}
