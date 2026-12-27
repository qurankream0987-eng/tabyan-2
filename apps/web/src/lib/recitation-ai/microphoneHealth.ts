/** A frame comes every 50 ms, so two seconds without one is a microphone that has stopped. */
const SILENT_AFTER_MS = 2_000;
/** A call or another app mutes the microphone and gives it back; past this, it is opened again. */
const MUTED_TOO_LONG_MS = 5_000;

export interface MicrophoneState {
  now: number;
  lastFrameAt: number;
  context: string;
  trackEnded: boolean;
  trackMuted: boolean;
}

/** ok: sound is coming. wait: it has just gone. resume: wake the audio. reopen: start the microphone again. */
export type MicrophoneAction = "ok" | "wait" | "resume" | "reopen";

/**
 * Decides, once a second, what a phone's microphone needs. Locking the screen, a call or
 * another app stops it without closing the session. A single late look is not enough to act on:
 * a page coming back from the background runs its timers before the frames that waited for it.
 */
export class MicrophoneHealth {
  private badLooks = 0;
  private mutedSince: number | null = null;
  private resumed = false;

  reset() {
    this.badLooks = 0;
    this.mutedSince = null;
    this.resumed = false;
  }

  look(state: MicrophoneState): MicrophoneAction {
    if (state.trackMuted && !state.trackEnded) {
      this.mutedSince ??= state.now;
      if (state.now - this.mutedSince < MUTED_TOO_LONG_MS) return "wait";
      this.mutedSince = state.now;
      return "reopen";
    }
    this.mutedSince = null;
    if (!state.trackEnded && state.context === "running" && state.now - state.lastFrameAt < SILENT_AFTER_MS) {
      this.reset();
      return "ok";
    }
    this.badLooks += 1;
    if (this.badLooks < 2) return "wait";
    if (!state.trackEnded && state.context !== "running" && !this.resumed) {
      this.resumed = true;
      return "resume";
    }
    return "reopen";
  }
}
