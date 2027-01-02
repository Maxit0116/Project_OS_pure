# Vendored sherpa-onnx KWS pack (Hey Pure)

Offline keyword-spotting assets for Project OS Pure’s always-on wake phrase
**Hey Pure**.

## Engine

- Runtime: [`@sherpaw/kws`](https://www.npmjs.com/package/@sherpaw/kws) (Apache-2.0)
  wrapping sherpa-onnx WASM keyword spotting.
- Acoustic model: [sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01](https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models)
  (Apache-2.0, English, open-vocabulary Zipformer KWS).
- Why this engine: open-vocabulary KWS encodes the fixed phrase as BPE keyword
  tokens — no paid SDK, no custom wake-word training pipeline, and continuous
  streaming inference (no Whisper record→transcribe gaps).

## Pack contents

| File | Role |
| --- | --- |
| `preload.data` | Concatenated int8 encoder/decoder/joiner ONNX + `tokens.txt` (~5.1 MB) |
| `preload.js.metadata` | Byte ranges for `@sherpaw/preloader` |
| `tokens.txt` | Reference copy of model tokens (also inside the pack) |
| `UPSTREAM_README.md` | Upstream model notes |

## How this pack was produced

Source release (unchanged weights):

```text
https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2
```

Packed files (int8 for size):

- `encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx` → `/encoder.onnx`
- `decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx` → `/decoder.onnx`
- `joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx` → `/joiner.onnx`
- `tokens.txt` → `/tokens.txt`

Keyword tokens for **HEY PURE** (SentencePiece BPE on `bpe.model`):

```text
▁HE Y ▁P URE
```

Runtime config lives in
`src/components/VoiceAssistant/heyPureKwsKeywords.ts` (score `1.5`,
threshold `0.25`).

## Rebuild

From a checkout that has the upstream tarball extracted:

```bash
python3 scripts/pack-kws-preload.py \
  --model-dir /path/to/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01 \
  --out-dir projectos/workbench/vendor/kws/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01
```

Vite stages these files into `public/models/kws/` at dev/build time via
`vite/offlineKwsAssets.ts` so listen-time spotting does not hit the network.
