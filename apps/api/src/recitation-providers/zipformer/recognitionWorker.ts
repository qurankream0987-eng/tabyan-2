import { logger } from "../../lib/logger";
import type { SpeechRecognitionProviderEvents } from "../types";
import { createZipformerProvider } from "./createZipformerProvider";
import type { FromWorker, ToWorker } from "./recognitionPool";
import { secondListenerEnabled, sharedTilawa } from "./tilawaListener";
import type { ZipformerStreamingProvider } from "./ZipformerStreamingProvider";
import { sharedZipformerModel } from "./zipformerModel";

/** One process of the RecognitionPool: both recognizers, and the sessions given to it. */
const sessions = new Map<number, ZipformerStreamingProvider>();
const post = (message: FromWorker) => { if (process.connected) process.send!(message, () => undefined); };

function open(id: number) {
  const tell = (name: keyof SpeechRecognitionProviderEvents) => (...args: unknown[]) => {
    const provider = sessions.get(id);
    if (provider) post({ id, name, args, stats: provider.stats() });
  };
  const provider = createZipformerProvider({
    onConnectionPhase: tell("onConnectionPhase"),
    onReady: tell("onReady"),
    onTranscript: tell("onTranscript"),
    onProviderEvent: tell("onProviderEvent"),
    onAudioAccepted: tell("onAudioAccepted"),
    onCommitAccepted: tell("onCommitAccepted"),
    onFinalized: tell("onFinalized"),
    onError: tell("onError"),
    onClose: tell("onClose"),
  });
  sessions.set(id, provider);
  provider.connect();
}

process.on("message", (message: ToWorker) => {
  if (message.type === "open") { open(message.id); return; }
  const provider = sessions.get(message.id);
  if (!provider) return;
  if (message.type === "audio") provider.appendAudioPcm16(Buffer.from(message.pcm.buffer, message.pcm.byteOffset, message.pcm.byteLength));
  else if (message.type === "expect") provider.noteExpected(message.words);
  else if (message.type === "commit") provider.commit(message.finalize, message.commitId);
  else {
    sessions.delete(message.id);
    provider.close();
  }
});

// The server is gone.
process.on("disconnect", () => process.exit(0));

// Loaded before anyone recites. A failure is told to each session, which tries again.
void Promise.allSettled([sharedZipformerModel(), secondListenerEnabled() ? sharedTilawa() : null]).then((loads) => {
  for (const load of loads) if (load.status === "rejected") logger.error({ err: load.reason }, "Recognition model unavailable");
  post({ warm: true });
});
