# ReadMyReadings

Turn a reading into audio that sounds like a person reading it to you.

Open a text, Markdown, Word, EPUB or PDF file, or a slideshow, pick a voice and speed, and download the result as audio, captions or text. Photos and images are planned.

Everything runs in your browser on local models, which download as the page opens and stay in the browser's cache. Files are never uploaded.

Live at **https://readmyreadings.ashtonsouth.me**.

## Status

| Step          | Today                                                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read the file | `.txt`, `.md`, `.docx`, `.pptx`, `.odp`, `.epub` and `.pdf`. Page numbers, headers, footers and footnotes are left out. Other file types are planned. |
| Scanned PDFs  | [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)'s PP-OCRv6 tiny models, on the CPU.                                                            |
| Speech        | [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), with 28 American and British English voices, on the CPU (a 92 MB download). The GPU is planned.  |
| Export        | M4B, MP3, Opus (where the browser can make it), WAV, captions (WebVTT) and text.                                                                      |

Planned work is in the [issues](https://github.com/ashton22305/readmyreadings/issues).

## How it fits together

```
file ──► extractor ──► Reading ──► SpeechEngine ──► GeneratedAudio ──► exporter
         src/lib/extract  (paragraphs)  src/lib/tts                    src/lib/export
```

- **Extractors** turn a file into a `Reading`: its paragraphs, in order, without what would interrupt a listener: page numbers, headers, footers and footnotes. Pages of a PDF that are only pictures go through `src/lib/scan` first.
- **Speech engines** implement `SpeechEngine` (`src/lib/tts/engine.ts`). `generateAudio` speaks each paragraph, reports progress, and records when each one starts and ends.
- **Exporters** turn the audio and text into files.

The page (`src/pages/index.astro`) is static HTML with a small script (`src/scripts/app.ts`) and no UI framework, so it loads fast.

## Development

Requires Node 22.

```sh
npm install
npm run dev      # http://localhost:4321
npm test         # unit tests (Vitest)
npm run check    # types, with TypeScript's strictest settings
npm run lint     # ESLint
npm run format   # rewrite files with Prettier's formatting
npm run build    # static site in dist/

npx playwright install   # once, to download the test browsers
npm run test:browser     # tests of the built site in Chromium, Firefox and WebKit
```

## Contributing

`main` is protected: changes go through a pull request, and the **Test**, **Build** and **Browser** checks run on each one. **Test** and **Build** must pass before it can be merged. Every push to `main` deploys to GitHub Pages.
