import type { SpeechRecognitionProvider } from "./types";

export interface ProviderSelectionEnvironment {
  provider: string | undefined;
  nodeEnv: string | undefined;
  nabrEnabled?: string | undefined;
  nabrShadowMode?: string | undefined;
  nabrOneShotTest?: string | undefined;
}

/** Tilawi or the zipformer serves every environment, whichever is named; Nabr is a gated one-shot test in development. */
export function selectSpeechRecognitionProvider(
  environment: ProviderSelectionEnvironment,
): SpeechRecognitionProvider["name"] | null {
  const { provider, nodeEnv } = environment;
  if (provider === "nabr") {
    return nodeEnv === "development"
      && environment.nabrEnabled === "true"
      && environment.nabrShadowMode === "true"
      && environment.nabrOneShotTest === "true"
      ? "nabr"
      : null;
  }
  return provider === "tilawi" || provider === "zipformer" ? provider : null;
}