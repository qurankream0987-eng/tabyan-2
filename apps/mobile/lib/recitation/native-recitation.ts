import { AudioManager, AudioRecorder } from "react-native-audio-api";
import { Platform } from "react-native";
import { apiOrigin } from "../trpc";
import { NativeRecitationCuePlayer } from "./native-recitation-cues";
import {
  NativeRecitationControllerCore,
  type NativeAudioRecorder,
  type NativeMatcherLike,
  type NativeRecitationRuntime,
  type NativeSocket,
} from "./native-recitation-controller";
import {
  NativeQuranLiveMatcher,
  type NativeRecitationCallbacks,
} from "./native-recitation-matcher";

export { confirmedWordKey, NativeQuranLiveMatcher } from "./native-recitation-matcher";
export type {
  CanonicalQuranWord,
  NativeMatcherDiagnostics,
  NativeRecitationCallbacks,
  NativeRecitationMatch,
  NativeRecitationMistake,
  NativeRecitationState,
  NativeRecitationSummary,
  NativeWordFeedback,
  NativeWordStateChange,
} from "./native-recitation-matcher";

/** The session that last took the iOS audio session; an older one ending late must not take the microphone from it. */
let audioSessionOwner: object | null = null;

/**
 * iOS gives an app a playback-only audio session by default, and the recorder cannot start in it.
 * Must be called before the permission request: both run in order on the same native queue,
 * so the category is in place before the recorder starts.
 */
function openRecordingAudioSession(owner: object) {
  if (Platform.OS !== "ios") return;
  audioSessionOwner = owner;
  AudioManager.setAudioSessionOptions({
    iosCategory: "playAndRecord",
    iosMode: "default",
    // Without defaultToSpeaker the cues would come out of the earpiece.
    iosOptions: ["defaultToSpeaker", "allowBluetoothHFP"],
    // iOS mutes vibration while the microphone records, unless asked; a mistake is told by one.
    iosAllowHaptics: true,
  });
}

function closeRecordingAudioSession(owner: object) {
  if (Platform.OS !== "ios" || audioSessionOwner !== owner) return;
  audioSessionOwner = null;
  AudioManager.setAudioSessionOptions({ iosCategory: "playback", iosMode: "default", iosOptions: [] });
}

function recitationWebSocketUrl() {
  const origin = process.env.EXPO_PUBLIC_WS_ORIGIN ?? apiOrigin();
  const websocketOrigin = origin
    .replace(/^https:/, "wss:")
    .replace(/^http:/, "ws:")
    .replace(/\/+$/, "");
  return `${websocketOrigin}/api/ws/recitation`;
}

export class NativeRecitationController extends NativeRecitationControllerCore {
  /** `runtime` replaces parts of the device runtime (the evaluation screen reads audio from files). */
  constructor(matcher: NativeMatcherLike, callbacks: NativeRecitationCallbacks = {}, runtime: Partial<NativeRecitationRuntime> = {}) {
    const cues = new NativeRecitationCuePlayer();
    super(matcher, callbacks, {
      isWeb: Platform.OS === "web",
      requestMicrophonePermission: async () => {
        openRecordingAudioSession(cues);
        return (await AudioManager.requestRecordingPermissions()) === "Granted";
      },
      getWebSocketUrl: recitationWebSocketUrl,
      createSocket: (url) => new WebSocket(url) as unknown as NativeSocket,
      createRecorder: () => new AudioRecorder() as unknown as NativeAudioRecorder,
      playCue: (cue) => cues.play(cue),
      prepareAudio: () => cues.prepare(),
      disposeAudio: () => {
        cues.dispose();
        closeRecordingAudioSession(cues);
      },
      ...runtime,
    });
  }
}
