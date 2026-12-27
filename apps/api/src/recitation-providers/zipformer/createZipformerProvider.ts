import type { SpeechRecognitionProviderEvents } from "../types";
import { secondListenerMode, sharedTilawa, TilawaListener } from "./tilawaListener";
import { sharedTilawaV3, TilawaV3Listener } from "./tilawaV3Listener";
import { ZIPFORMER_INPUT_SAMPLE_RATE_HZ, ZipformerStreamingProvider } from "./ZipformerStreamingProvider";
import { sharedZipformerModel } from "./zipformerModel";

/**
 * Second listener behind TABYAN_AI_SECOND_LISTENER:
 * - "tilawa"    (default): Tilawa v6 via @tilawa/core 3.0.0
 * - "tilawa-v3" (opt-in):  Tilawa v3 lite via direct onnxruntime-node wrapper
 */
export function createZipformerProvider(events: SpeechRecognitionProviderEvents) {
  const mode = secondListenerMode();
  const loadSecond = mode === "tilawa-v3"
    ? async () => {
        const [v3, model] = await Promise.all([sharedTilawaV3(), sharedZipformerModel()]);
        return new TilawaV3Listener(v3, model.quran.texts);
      }
    : mode === "tilawa"
      ? async () => {
          const [tilawa, model] = await Promise.all([sharedTilawa(), sharedZipformerModel()]);
          return new TilawaListener(tilawa, model.quran.ayahs);
        }
      : null;
  return new ZipformerStreamingProvider(events, sharedZipformerModel, ZIPFORMER_INPUT_SAMPLE_RATE_HZ, loadSecond);
}
