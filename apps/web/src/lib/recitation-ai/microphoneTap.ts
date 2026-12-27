import { PROCESSOR_SOURCE } from "./pcm-worklet-source";

/** The microphone's sound as it leaves the audio graph: 50 ms frames of PCM16 at the context's own rate. */
export interface MicrophoneTap {
  readonly node: AudioNode;
  readonly kind: "worklet" | "script";
  onFrame: (frame: ArrayBuffer) => void;
  /** Blocks of 128 samples whose sound never came. */
  onIdle: (blocks: number) => void;
  /** Hands over what is left, then resolves; nothing comes after. */
  flush(): Promise<void>;
  close(): void;
}

/**
 * Before iOS 16.4 WebKit loses sound once a page uses an AudioWorklet: the device asks for
 * several blocks at once, the worklet's thread fills them late, and the blocks still under way
 * are counted wrong, so some are never made. A quarter of the recitation went missing, whatever
 * the sample rate. A context that never loads a worklet makes its blocks in step and loses none.
 * Every browser on iOS is WebKit.
 */
export function workletLosesSound(userAgent: string, maxTouchPoints: number) {
  const version = /(?:iPhone|iPad|iPod).*? OS (\d+)_(\d+)/.exec(userAgent)
    // An iPad asks for desktop pages as a Mac; only its touch screen gives it away.
    ?? (maxTouchPoints > 1 ? /Macintosh.* Version\/(\d+)\.(\d+)/.exec(userAgent) : null);
  if (!version) return false;
  const [major, minor] = [Number(version[1]), Number(version[2])];
  return major < 16 || (major === 16 && minor < 4);
}

/** Longer than the page's own pauses between words, short enough for letters to follow the voice. */
export const SCRIPT_BUFFER = 4096;
const BLOCK = 128;
const FLUSH_WAIT_MS = 300;

export function scriptTap(context: AudioContext): MicrophoneTap {
  const node = context.createScriptProcessor(SCRIPT_BUFFER, 1, 1);
  let frame = new Int16Array(Math.round(context.sampleRate / 20));
  let index = 0;
  let finish: (() => void) | null = null;
  let finished = false;
  let buffers = 0;
  let onTime = Infinity;
  const tap: MicrophoneTap = {
    node,
    kind: "script",
    onFrame: () => {},
    onIdle: () => {},
    flush: () => new Promise((resolve) => {
      if (finished) { resolve(); return; }
      finish = () => {
        finished = true;
        finish = null;
        if (index > 0) tap.onFrame(frame.slice(0, index).buffer);
        resolve();
      };
      // A context that has stopped sends no last buffer.
      setTimeout(() => finish?.(), FLUSH_WAIT_MS);
    }),
    close: () => { finished = true; node.onaudioprocess = null; node.disconnect(); },
  };
  node.onaudioprocess = (event) => {
    if (finished) return;
    const input = event.inputBuffer.getChannelData(0);
    // There are two buffers. A page busy for longer than one of them finds it written over.
    buffers += 1;
    const late = context.currentTime * context.sampleRate - buffers * SCRIPT_BUFFER;
    onTime = Math.min(onTime, late);
    if (late - onTime >= SCRIPT_BUFFER) {
      tap.onIdle(SCRIPT_BUFFER / BLOCK);
      onTime = Math.max(onTime, late - 2 * SCRIPT_BUFFER);
    }
    for (let i = 0; i < input.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, input[i] || 0));
      frame[index++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      if (index === frame.length) {
        tap.onFrame(frame.buffer);
        frame = new Int16Array(frame.length);
        index = 0;
      }
    }
    finish?.();
  };
  return tap;
}

export async function workletTap(context: AudioContext): Promise<MicrophoneTap> {
  const url = URL.createObjectURL(new Blob([PROCESSOR_SOURCE], { type: "application/javascript" }));
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const node = new AudioWorkletNode(context, "tabyan-pcm");
  let flushed: (() => void) | null = null;
  const tap: MicrophoneTap = {
    node,
    kind: "worklet",
    onFrame: () => {},
    onIdle: () => {},
    flush: () => new Promise((resolve) => { flushed = resolve; node.port.postMessage({ t: "flush" }); }),
    close: () => { node.port.onmessage = null; node.disconnect(); },
  };
  node.port.onmessage = (event: MessageEvent<ArrayBuffer | { t: "flushed" } | { t: "idle"; blocks: number }>) => {
    if (event.data instanceof ArrayBuffer) tap.onFrame(event.data);
    else if (event.data.t === "flushed") flushed?.();
    else tap.onIdle(event.data.blocks);
  };
  return tap;
}

export function openTap(context: AudioContext): Promise<MicrophoneTap> {
  return !window.AudioWorkletNode || workletLosesSound(navigator.userAgent, navigator.maxTouchPoints ?? 0)
    ? Promise.resolve(scriptTap(context))
    : workletTap(context);
}
