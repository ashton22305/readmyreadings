# ReadMyReadings

Turn a reading into audio that sounds like a person reading it to you.

Open a text or Markdown file. You check the text, pick a voice and speed, and download the result as audio, captions, or the reading script. The text is read as written, in order. PDFs, Word documents, slides, EPUB and images are planned.

Everything runs in your browser on local models. Files are never uploaded, and no model is downloaded until you ask for it.

Live at **https://readmyreadings.ashtonsouth.me**.

## Status

This is an early skeleton. The whole flow works end to end, with no models wired up yet:

| Step | Today |
| --- | --- |
| Read the file | `.txt` and `.md`. PDF, DOCX, slides, EPUB and images are listed but not supported yet. |
| Plan the reading | Reads the text as written. Headings can be left out. |
| Speech | A placeholder engine makes silence of the right length. |
| Export | WAV, WebVTT captions, reading script (.txt). MP3, M4B and Opus are planned. |

## How it fits together

```
file ──► extractor ──► SourceDocument ──► planReading ──► ReadingScript ──► SpeechEngine ──► GeneratedAudio ──► exporter
         src/lib/extract   (labelled blocks)  src/lib/reading   (what is spoken)   src/lib/tts                        src/lib/export
```

- **Extractors** turn a file into its text, in order, with headings marked.
- **`planReading`** turns that into what is read aloud. It doesn't change the words.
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
