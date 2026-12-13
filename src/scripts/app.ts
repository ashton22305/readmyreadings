import { exportReading } from '../lib/export/formats';
import { encodeWav } from '../lib/export/wav';
import { extractDocument } from '../lib/extract';
import { planReading } from '../lib/reading/plan';
import type { FootnoteMode, ReadingOptions, ReadingScript, SourceDocument } from '../lib/reading/types';
import { estimateSeconds, PlaceholderEngine, type SpeechEngine } from '../lib/tts/engine';
import { generateAudio, type GeneratedAudio } from '../lib/tts/generate';

const SEGMENT_LABELS: Record<string, string> = {
  heading: 'Heading',
  body: '',
  footnote: '', // the text already starts "Footnote 1:"
  caption: 'Caption',
  'speaker-notes': 'Speaker notes',
};

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min ${s} s`;
  return `${s} s`;
}

export function startApp(): void {
  const ui = {
    error: $<HTMLDivElement>('error'),
    fileInput: $<HTMLInputElement>('file-input'),
    optionsForm: $<HTMLFormElement>('reading-options'),
    previewEmpty: $('preview-empty'),
    preview: $('preview'),
    previewSummary: $('preview-summary'),
    previewSegments: $<HTMLOListElement>('preview-segments'),
    skippedSummary: $('skipped-summary'),
    skippedList: $<HTMLUListElement>('skipped-list'),
    voiceForm: $<HTMLFormElement>('voice-form'),
    voiceSelect: $<HTMLSelectElement>('voice-select'),
    speedInput: $<HTMLInputElement>('speed-input'),
    speedOutput: $<HTMLOutputElement>('speed-output'),
    generateButton: $<HTMLButtonElement>('generate-button'),
    cancelButton: $<HTMLButtonElement>('cancel-button'),
    progressArea: $('progress-area'),
    progressBar: $<HTMLProgressElement>('progress-bar'),
    progressText: $('progress-text'),
    progressCurrent: $('progress-current'),
    outputEmpty: $('output-empty'),
    output: $('output'),
    audioPlayer: $<HTMLAudioElement>('audio-player'),
    chaptersArea: $('chapters-area'),
    chaptersList: $<HTMLOListElement>('chapters-list'),
    formatSelect: $<HTMLSelectElement>('format-select'),
    downloadButton: $<HTMLButtonElement>('download-button'),
  };

  const engine: SpeechEngine = new PlaceholderEngine();
  let doc: SourceDocument | undefined;
  let script: ReadingScript | undefined;
  let audio: GeneratedAudio | undefined;
  let audioUrl: string | undefined;
  let running: AbortController | undefined;

  for (const voice of engine.voices()) {
    ui.voiceSelect.append(new Option(voice.name, voice.id));
  }

  const showError = (message?: string) => {
    ui.error.textContent = message ?? '';
    ui.error.hidden = !message;
  };

  const readOptions = (): ReadingOptions => {
    const data = new FormData(ui.optionsForm);
    return {
      footnotes: (data.get('footnotes') as FootnoteMode | null) ?? 'inline',
      readHeadings: data.has('readHeadings'),
      readCaptions: data.has('readCaptions'),
      readSpeakerNotes: data.has('readSpeakerNotes'),
    };
  };

  const speed = () => Number(ui.speedInput.value);

  const clearAudio = () => {
    running?.abort();
    audio = undefined;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = undefined;
    ui.audioPlayer.removeAttribute('src');
    ui.output.hidden = true;
    ui.outputEmpty.hidden = false;
    ui.progressArea.hidden = true;
  };

  const renderPreview = () => {
    clearAudio();
    script = doc ? planReading(doc, readOptions()) : undefined;
    ui.preview.hidden = !script;
    ui.previewEmpty.hidden = !!script;
    ui.generateButton.disabled = !script || script.segments.length === 0;
    if (!script) return;

    const words = script.segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
    const seconds = estimateSeconds(script.segments.map((s) => s.text).join(' '), speed());
    ui.previewSummary.textContent =
      script.segments.length === 0
        ? 'Nothing in this file would be read aloud.'
        : `${script.segments.length} parts, ${words.toLocaleString()} words, about ${formatDuration(seconds)} at the chosen speed.`;

    ui.previewSegments.replaceChildren(
      ...script.segments.map((segment) => {
        const li = document.createElement('li');
        const label = SEGMENT_LABELS[segment.kind];
        if (label) {
          const tag = document.createElement('strong');
          tag.textContent = `${label}: `;
          li.append(tag);
        }
        li.append(segment.text);
        li.dataset.segmentId = segment.id;
        return li;
      }),
    );

    ui.skippedSummary.textContent = `Left out (${script.skipped.length})`;
    ui.skippedList.replaceChildren(
      ...script.skipped.map((s) => {
        const li = document.createElement('li');
        li.textContent = `${s.text} (${s.reason})`;
        return li;
      }),
    );
  };

  ui.fileInput.addEventListener('change', async () => {
    showError();
    doc = undefined;
    const file = ui.fileInput.files?.[0];
    if (file) {
      try {
        doc = await extractDocument(file);
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
    }
    renderPreview();
  });

  ui.optionsForm.addEventListener('change', renderPreview);
  ui.optionsForm.addEventListener('submit', (e) => e.preventDefault());

  ui.speedInput.addEventListener('input', () => {
    ui.speedOutput.textContent = `${speed().toFixed(1)}×`;
  });
  ui.speedInput.addEventListener('change', renderPreview);
  ui.voiceSelect.addEventListener('change', clearAudio);

  ui.voiceForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!script) return;
    const current = script;
    clearAudio();
    showError();
    const controller = new AbortController();
    running = controller;

    ui.generateButton.disabled = true;
    ui.cancelButton.hidden = false;
    ui.progressArea.hidden = false;
    ui.progressBar.max = current.segments.length;
    ui.progressBar.value = 0;
    ui.progressText.textContent = `Creating audio: 0 of ${current.segments.length} parts`;
    ui.progressCurrent.textContent = '';

    try {
      audio = await generateAudio(current, engine, {
        voiceId: ui.voiceSelect.value,
        speed: speed(),
        signal: controller.signal,
        onProgress: ({ done, total, segmentId }) => {
          ui.progressBar.value = done;
          ui.progressText.textContent = `Creating audio: ${done} of ${total} parts`;
          const segment = current.segments.find((s) => s.id === segmentId);
          ui.progressCurrent.textContent = segment ? `Just finished: ${segment.text.slice(0, 140)}${segment.text.length > 140 ? '…' : ''}` : '';
        },
      });
      ui.progressText.textContent = `Done: ${formatDuration(audio.durationSeconds)} of audio.`;
      ui.progressCurrent.textContent = '';
      showOutput(audio);
    } catch (err) {
      if (controller.signal.aborted) {
        ui.progressText.textContent = 'Cancelled.';
      } else {
        showError(err instanceof Error ? err.message : String(err));
        ui.progressArea.hidden = true;
      }
    } finally {
      if (running === controller) running = undefined;
      ui.generateButton.disabled = !script || script.segments.length === 0;
      ui.cancelButton.hidden = true;
    }
  });

  ui.cancelButton.addEventListener('click', () => running?.abort());

  const showOutput = (result: GeneratedAudio) => {
    audioUrl = URL.createObjectURL(new Blob([encodeWav(result.samples, result.sampleRate) as BlobPart], { type: 'audio/wav' }));
    ui.audioPlayer.src = audioUrl;
    ui.output.hidden = false;
    ui.outputEmpty.hidden = true;
    ui.chaptersArea.hidden = result.chapters.length === 0;
    ui.chaptersList.replaceChildren(
      ...result.chapters.map((chapter) => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = `${chapter.title} (${formatDuration(chapter.startSeconds)})`;
        button.addEventListener('click', () => {
          ui.audioPlayer.currentTime = chapter.startSeconds;
          void ui.audioPlayer.play();
        });
        li.append(button);
        return li;
      }),
    );
  };

  ui.downloadButton.addEventListener('click', () => {
    if (!script || !audio) return;
    try {
      const file = exportReading(ui.formatSelect.value, script, audio);
      const url = URL.createObjectURL(new Blob([file.data as BlobPart], { type: file.mimeType }));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  });
}
