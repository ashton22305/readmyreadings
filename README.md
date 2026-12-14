# ReadMyReadings

Turn a reading into audio that sounds like a person reading it to you.

Open a reading in your browser: text and Markdown files today, with PDFs, Word documents, slides and images planned. ReadMyReadings pulls out the text the way a human reader would read it aloud: page numbers and running headers are left out, footnotes are read where they are cited (or skipped), and paragraphs split across pages are read as one. You check the text, pick a voice and speed, and download the result as audio, an audiobook, captions, or the reading script.

Everything runs in your browser on local models. Files are never uploaded, and no model is downloaded until you ask for it.

Live at **https://readmyreadings.ashtonsouth.me**.

## Status

Text and Markdown files can be turned into audio today. Other file types come next.

| Step | Today |
| --- | --- |
| Read the file | `.txt` and `.md`. PDF, Word, slides, EPUB and images aren't supported yet. |
| Plan the reading | Skips page furniture, places footnotes, joins split paragraphs. |
| Speech | [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), with 28 American and British English voices, on the CPU or the GPU. |
| Export | M4B, MP3, Opus, WAV, captions (WebVTT) and the reading script (`.txt`). |

Planned work is in the [issues](https://github.com/ashton22305/readmyreadings/issues), grouped into epics.

## How it fits together

```
file ──► extractor ──► SourceDocument ──► planReading ──► ReadingScript ──► SpeechEngine ──► GeneratedAudio ──► exporter
         src/lib/extract   (labelled blocks)  src/lib/reading   (what is spoken)   src/lib/tts                        src/lib/export
```

- **Extractors** label every block on the page: heading, paragraph, footnote, page header, page number, caption, speaker notes. For PDFs, slides and images this will be done by a local document model.
- **`planReading`** decides what a person would say aloud, and in what order. It is pure and fully tested.
- **Speech engines** implement `SpeechEngine` (`src/lib/tts/engine.ts`). `generateAudio` speaks each segment, reports progress, and records chapter and caption timings.
- **Exporters** turn the audio and script into files.

The page (`src/pages/index.astro`) is static HTML with a small script (`src/scripts/app.ts`) and no UI framework, so it loads fast.

## Development

Requires Node 22.

```sh
npm install
npm run dev      # http://localhost:4321
npm test         # unit tests (Vitest)
npm run check    # type check
npm run build    # static site in dist/
```

## Contributing

`main` is protected: changes go through a pull request, and the **Test** and **Build** checks must pass before it can be merged. Every push to `main` deploys to GitHub Pages.
