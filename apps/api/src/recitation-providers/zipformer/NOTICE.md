# Zipformer recitation model

- Model: `zipformer_p-arabic-v3` (v3.1, int8 ONNX) by Quran-Lab, https://huggingface.co/Quran-Lab/zipformer_p-arabic-v3
- Weights downloaded at build time by `tools/scripts/fetch-zipformer-model.mjs`, unmodified.
- `tokens.txt` is the model's unit list, unmodified. `quran-phonemes.json.gz` is derived from
  Quran-Lab's `ordered_quran_phonemes.json` by `tools/scripts/build-quran-phonemes.ts`.
- License of all three: Quran-Lab No-Profit License 1.2 (`LICENSE-QuranLab-NPL-1.2.txt`).

What the license asks of Tabyan:

- The recitation feature this model powers may never be charged for: no payment, subscription,
  paywall, paid trial, or advertising on it. If that ever changes, switch to Tilawi first.
- The derived phoneme file stays under the same license, and the license text ships with it.

The model card also asks that apps tell people automatic feedback can be wrong and does not
replace a qualified teacher.

Switching: `TABYAN_AI_ASR_PROVIDER=zipformer` or `tilawi`.
