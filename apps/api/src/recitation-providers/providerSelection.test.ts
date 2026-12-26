import assert from "node:assert/strict";
import test from "node:test";
import { selectSpeechRecognitionProvider } from "./providerSelection";

test("Tilawi and the zipformer are the only providers selectable by name alone", () => {
  assert.equal(selectSpeechRecognitionProvider({ provider: "zipformer", nodeEnv: "production" }), "zipformer");
  assert.equal(selectSpeechRecognitionProvider({ provider: "tilawi", nodeEnv: "production", nabrEnabled: "true" }), "tilawi");
  for (const provider of ["openai", "nvidia", "speechmatics", "tarteel", "unknown", undefined]) {
    assert.equal(selectSpeechRecognitionProvider({ provider, nodeEnv: "production" }), null);
  }
});

test("Nabr is selectable only by development provider name and all explicit one-shot shadow gates", () => {
  const base = {
    provider: "nabr",
    nodeEnv: "development",
  };
  assert.equal(selectSpeechRecognitionProvider({
    ...base,
    nabrEnabled: "true",
    nabrShadowMode: undefined,
    nabrOneShotTest: "true",
  }), null);
  assert.equal(selectSpeechRecognitionProvider({
    ...base,
    nabrEnabled: undefined,
    nabrShadowMode: "true",
    nabrOneShotTest: "true",
  }), null);
  assert.equal(selectSpeechRecognitionProvider({
    ...base,
    nabrEnabled: "false",
    nabrShadowMode: "true",
    nabrOneShotTest: "true",
  }), null);
  assert.equal(selectSpeechRecognitionProvider({
    ...base,
    nabrEnabled: "true",
    nabrShadowMode: "false",
    nabrOneShotTest: "true",
  }), null);
  assert.equal(selectSpeechRecognitionProvider({
    ...base,
    nabrEnabled: "true",
    nabrShadowMode: "true",
    nabrOneShotTest: undefined,
  }), null);
  assert.equal(selectSpeechRecognitionProvider({
    ...base,
    nabrEnabled: "true",
    nabrShadowMode: "true",
    nabrOneShotTest: "true",
  }), "nabr");
  assert.equal(selectSpeechRecognitionProvider({
    ...base,
    nodeEnv: "production",
    nabrEnabled: "true",
    nabrShadowMode: "true",
    nabrOneShotTest: "true",
  }), null);
});

test("production selection stays Tilawi when Nabr is enabled but not selected", () => {
  assert.equal(selectSpeechRecognitionProvider({
    provider: "tilawi",
    nodeEnv: "production",
    nabrEnabled: "true",
    nabrShadowMode: "true",
  }), "tilawi");
});
