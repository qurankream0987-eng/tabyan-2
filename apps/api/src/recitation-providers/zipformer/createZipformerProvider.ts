import type { SpeechRecognitionProviderEvents } from "../types";
import { secondListenerEnabled, sharedTilawa, TilawaListener } from "./tilawaListener";
import { ZIPFORMER_INPUT_SAMPLE_RATE_HZ, ZipformerStreamingProvider } from "./ZipformerStreamingProvider";
import { sharedZipformerModel } from "./zipformerModel";

/** With TABYAN_AI_SECOND_LISTENER=tilawa, a mistake needs both recognizers. */
export function createZipformerProvider(events: SpeechRecognitionProviderEvents) {
  const second = async () => {
    const [tilawa, model] = await Promise.all([sharedTilawa(), sharedZipformerModel()]);
    return new TilawaListener(tilawa, model.quran.ayahs);
  };
  return new ZipformerStreamingProvider(events, sharedZipformerModel, ZIPFORMER_INPUT_SAMPLE_RATE_HZ, secondListenerEnabled() ? second : null);
}
