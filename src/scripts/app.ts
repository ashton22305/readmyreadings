import { exportReading } from '../lib/export/formats';
import { wavBlob } from '../lib/export/wav';
import { extractDocument } from '../lib/extract';
import { planReading } from '../lib/reading/plan';
import type { FootnoteMode, ReadingOptions, ReadingScript, SourceDocument } from '../lib/reading/types';
import { estimateSeconds, PlaceholderEngine, type SpeechEngine } from '../lib/tts/engine';
import { generateAudio, type GeneratedAudio } from '../lib/tts/generate';
import { BadOutputError, KokoroEngine } from '../lib/tts/kokoro';
import { KOKORO_SIZE_MB, kokoroFileUrls, MODEL_CACHE } from '../lib/tts/kokoro-protocol';
import { allCached, detectDevice, type Device } from '../lib/models/runtime';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

/** "About 4 min", for the length of a whole reading. */
export function formatLength(seconds: number): string {
  if (seconds < 60) return `About ${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `About ${minutes} min`;
  return `About ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** "1:05", for a position in the audio. */
export function formatClock(seconds: number): string {
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function startApp(): void {
  const ui = {
    error: $<HTMLDivElement>('error'),
    fileInput: $<HTMLInputElement>('file-input'),
    dropZone: $<HTMLLabelElement>('drop-zone'),
    readingHeading: $('reading-heading'),
    readingLength: $('reading-length'),
    optionsForm: $<HTMLFormElement>('reading-options'),
    previewSegments: $<HTMLOListElement>('preview-segments'),
    skipped: $<HTMLDetailsElement>('skipped'),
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
    output: $('output'),
    audioPlayer: $<HTMLAudioElement>('audio-player'),
    chaptersList: $<HTMLOListElement>('chapters-list'),
    formatSelect: $<HTMLSelectElement>('format-select'),
    downloadButton: $<HTMLButtonElement>('download-button'),
    speechModelButton: document.querySelector<HTMLButtonElement>('[data-model-id="speech-model"]'),
    speechModelSize: document.querySelector<HTMLElement>('[data-model-size="speech-model"]'),
    speechDeviceRadios: [...document.querySelectorAll<HTMLInputElement>('[data-model-device="speech-model"] input')],
  };

  let engine: SpeechEngine = new PlaceholderEngine();
  let doc: SourceDocument | undefined;
  let script: ReadingScript | undefined;
  let audio: GeneratedAudio | undefined;
  let audioUrl: string | undefined;
  let running: AbortController | undefined;

  const showVoices = () => {
    ui.voiceSelect.replaceChildren(...engine.voices().map((voice) => new Option(voice.name, voice.id)));
  };
  showVoices();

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

  const segmentItem = (id: string) => ui.previewSegments.querySelector<HTMLLIElement>(`[data-segment-id="${id}"]`);

  const clearProgressMarks = () => {
    for (const li of ui.previewSegments.querySelectorAll('[data-state]')) li.removeAttribute('data-state');
  };

  const clearAudio = () => {
    running?.abort();
    audio = undefined;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = undefined;
    ui.audioPlayer.removeAttribute('src');
    ui.output.hidden = true;
    ui.progressArea.hidden = true;
    clearProgressMarks();
  };

  const renderPreview = () => {
    clearAudio();
    script = doc ? planReading(doc, readOptions()) : undefined;
    const hasText = !!script && script.segments.length > 0;
    ui.generateButton.disabled = !hasText;
    if (!script) {
      ui.readingHeading.textContent = 'Reading';
      ui.readingLength.textContent = '';
      ui.previewSegments.replaceChildren();
      ui.previewSegments.hidden = true;
      ui.skipped.hidden = true;
      return;
    }

    ui.readingHeading.textContent = script.title ?? script.fileName;
    ui.readingLength.textContent = hasText
      ? formatLength(estimateSeconds(script.segments.map((s) => s.text).join(' '), speed()))
      : 'Nothing here to read aloud.';

    ui.previewSegments.replaceChildren(
      ...script.segments.map((segment) => {
        const li = document.createElement('li');
        li.textContent = segment.text;
        li.dataset.segmentId = segment.id;
        li.dataset.kind = segment.kind;
        return li;
      }),
    );
    ui.previewSegments.hidden = !hasText;

    ui.skipped.hidden = script.skipped.length === 0;
    ui.skippedSummary.textContent = `${script.skipped.length} left out`;
    ui.skippedList.replaceChildren(
      ...script.skipped.map((s) => {
        const li = document.createElement('li');
        li.textContent = s.text;
        li.title = s.reason;
        return li;
      }),
    );
  };

  const loadFile = async (file: File | undefined) => {
    showError();
    doc = undefined;
    if (file) {
      try {
        doc = await extractDocument(file);
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
    }
    ui.dropZone.toggleAttribute('data-compact', !!doc);
    renderPreview();
  };

  ui.fileInput.addEventListener('change', () => loadFile(ui.fileInput.files?.[0]));

  // Drop a file anywhere on the page, not only on the drop zone.
  let dragDepth = 0;
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
  document.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    ui.dropZone.setAttribute('data-over', '');
  });
  document.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) {
      dragDepth = 0;
      ui.dropZone.removeAttribute('data-over');
    }
  });
  document.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    ui.dropZone.removeAttribute('data-over');
    void loadFile(e.dataTransfer?.files[0]);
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
    const first = current.segments[0];
    if (first) segmentItem(first.id)?.setAttribute('data-state', 'current');

    try {
      audio = await generateAudio(current, engine, {
        voiceId: ui.voiceSelect.value,
        speed: speed(),
        signal: controller.signal,
        onProgress: ({ done, total, segmentId }) => {
          ui.progressBar.value = done;
          ui.progressText.textContent = `${done} of ${total}`;
          segmentItem(segmentId)?.setAttribute('data-state', 'done');
          const next = current.segments[done];
          if (next) {
            const li = segmentItem(next.id);
            li?.setAttribute('data-state', 'current');
            li?.scrollIntoView({ block: 'nearest' });
          }
        },
      });
      ui.progressArea.hidden = true;
      clearProgressMarks();
      showOutput(audio);
    } catch (err) {
      ui.progressArea.hidden = true;
      clearProgressMarks();
      if (!controller.signal.aborted) showError(err instanceof Error ? err.message : String(err));
    } finally {
      if (running === controller) running = undefined;
      ui.generateButton.disabled = !script || script.segments.length === 0;
      ui.cancelButton.hidden = true;
    }
  });

  ui.cancelButton.addEventListener('click', () => running?.abort());

  // The speech model: download it on request, or start it straight away if the browser already has it.
  // It runs on the CPU unless the user switches it to the GPU; on WebGPU some browsers and GPUs
  // produce noise instead of speech, so the CPU is the default.
  const DEVICE_KEY = 'speech-device';
  let speechDevice: Device = localStorage.getItem(DEVICE_KEY) === 'webgpu' ? 'webgpu' : 'wasm';
  let kokoro: KokoroEngine | undefined;
  // Bumped whenever the device changes, so a load that finishes late is thrown away.
  let speechLoadId = 0;
  let loadingSpeech: Promise<void> | undefined;

  const setModelButton = (text: string, disabled: boolean) => {
    if (!ui.speechModelButton) return;
    ui.speechModelButton.textContent = text;
    ui.speechModelButton.disabled = disabled;
  };

  const showDevice = () => {
    for (const radio of ui.speechDeviceRadios) radio.checked = radio.value === speechDevice;
    if (ui.speechModelSize) ui.speechModelSize.textContent = ` · ${KOKORO_SIZE_MB[speechDevice]} MB`;
  };

  const loadSpeechModel = () => {
    loadingSpeech ??= (async () => {
      const loadId = speechLoadId;
      setModelButton('Downloading', true);
      try {
        const loaded = await KokoroEngine.load(speechDevice, (fraction) => {
          if (loadId === speechLoadId && fraction !== undefined) {
            setModelButton(fraction < 1 ? `Downloading ${Math.round(fraction * 100)}%` : 'Starting', true);
          }
        });
        if (loadId !== speechLoadId) {
          loaded.dispose();
          return;
        }
        if (running) running.abort();
        kokoro = loaded;
        engine = loaded;
        showVoices();
        clearAudio();
        setModelButton('Ready', true);
      } catch (err) {
        if (loadId !== speechLoadId) return;
        loadingSpeech = undefined;
        if (err instanceof BadOutputError && speechDevice === 'webgpu') {
          disableGpu('The GPU produced noise instead of speech in this browser.');
          switchDevice('wasm');
          showError(err.message);
          return;
        }
        setModelButton('Try again', false);
        showError(err instanceof Error ? err.message : String(err));
      }
    })();
    return loadingSpeech;
  };

  /** Start the model if this device's files are already downloaded; otherwise wait for the button. */
  const startIfCached = async () => {
    if (await allCached(MODEL_CACHE, kokoroFileUrls(speechDevice))) void loadSpeechModel();
  };

  const disableGpu = (reason: string) => {
    const gpu = ui.speechDeviceRadios.find((r) => r.value === 'webgpu');
    if (!gpu) return;
    gpu.disabled = true;
    gpu.closest('label')?.setAttribute('title', reason);
  };

  const switchDevice = (device: Device) => {
    if (device === speechDevice) return;
    speechDevice = device;
    localStorage.setItem(DEVICE_KEY, device);
    speechLoadId++;
    loadingSpeech = undefined;
    running?.abort();
    kokoro?.dispose();
    kokoro = undefined;
    engine = new PlaceholderEngine();
    showVoices();
    clearAudio();
    showDevice();
    // Each device has its own model file, so switching may need a new download.
    setModelButton('Download', false);
    void startIfCached();
  };

  ui.speechModelButton?.addEventListener('click', () => void loadSpeechModel());
  for (const radio of ui.speechDeviceRadios) {
    radio.addEventListener('change', () => {
      if (radio.checked) switchDevice(radio.value as Device);
    });
  }
  showDevice();
  void (async () => {
    if ((await detectDevice()) !== 'webgpu') {
      disableGpu("This browser can't use the GPU (WebGPU is off or unsupported).");
      if (speechDevice === 'webgpu') {
        speechDevice = 'wasm';
        showDevice();
      }
    }
    await startIfCached();
  })();

  const showOutput = (result: GeneratedAudio) => {
    audioUrl = URL.createObjectURL(wavBlob(result.chunks, result.sampleRate));
    ui.audioPlayer.src = audioUrl;
    ui.output.hidden = false;
    ui.chaptersList.hidden = result.chapters.length < 2;
    ui.chaptersList.replaceChildren(
      ...result.chapters.map((chapter) => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = `${chapter.title} `;
        const time = document.createElement('span');
        time.className = 'text-forest-600';
        time.textContent = formatClock(chapter.startSeconds);
        button.append(time);
        button.addEventListener('click', () => {
          ui.audioPlayer.currentTime = chapter.startSeconds;
          void ui.audioPlayer.play();
        });
        li.append(button);
        return li;
      }),
    );
  };

  ui.downloadButton.addEventListener('click', async () => {
    if (!script || !audio) return;
    showError();
    const label = ui.downloadButton.textContent;
    ui.downloadButton.disabled = true;
    try {
      const file = await exportReading(ui.formatSelect.value, script, audio, (fraction) => {
        ui.downloadButton.textContent = `Encoding ${Math.round(fraction * 100)}%`;
      });
      const url = URL.createObjectURL(file.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      ui.downloadButton.textContent = label;
      ui.downloadButton.disabled = false;
    }
  });
}
