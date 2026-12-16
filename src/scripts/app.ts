import { exportReading } from '../lib/export/formats';
import { wavBlob } from '../lib/export/wav';
import { extractDocument } from '../lib/extract';
import { ScanNeededError } from '../lib/extract/options';
import type { Reading } from '../lib/reading/types';
import type { SpeechEngine } from '../lib/tts/engine';
import { estimateAudioSeconds, generateAudio, type GeneratedAudio } from '../lib/tts/generate';
import { BadOutputError, KokoroEngine } from '../lib/tts/kokoro';
import { KOKORO_SIZE_MB } from '../lib/tts/kokoro-protocol';
import { loadScanModel } from '../lib/scan/model';
import type { ScanFiles } from '../lib/scan/scan-protocol';
import { detectDevice, type Device } from '../lib/models/runtime';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

/** "About 4 min", for the length of the audio a reading will make. */
export function formatLength(seconds: number): string {
  if (seconds < 60) return `About ${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `About ${minutes} min`;
  return `About ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function startApp(): void {
  const ui = {
    error: $<HTMLDivElement>('error'),
    fileInput: $<HTMLInputElement>('file-input'),
    fileProgress: $('file-progress'),
    fileProgressText: $('file-progress-text'),
    fileProgressBar: $<HTMLProgressElement>('file-progress-bar'),
    fileCancelButton: $<HTMLButtonElement>('file-cancel-button'),
    filePicker: $('file-picker'),
    dropZone: $<HTMLLabelElement>('drop-zone'),
    openFile: $('open-file'),
    fileName: $('file-name'),
    replaceButton: $<HTMLButtonElement>('replace-button'),
    removeButton: $<HTMLButtonElement>('remove-button'),
    nothingToRead: $('nothing-to-read'),
    previewSegments: $<HTMLOListElement>('preview-segments'),
    listenForm: $<HTMLFormElement>('listen-form'),
    voiceSelect: $<HTMLSelectElement>('voice-select'),
    speedInput: $<HTMLInputElement>('speed-input'),
    speedOutput: $<HTMLOutputElement>('speed-output'),
    generateButton: $<HTMLButtonElement>('generate-button'),
    cancelButton: $<HTMLButtonElement>('cancel-button'),
    audioLength: $('audio-length'),
    progressArea: $('progress-area'),
    progressBar: $<HTMLProgressElement>('progress-bar'),
    progressText: $('progress-text'),
    output: $('output'),
    audioPlayer: $<HTMLAudioElement>('audio-player'),
    formatSelect: $<HTMLSelectElement>('format-select'),
    downloadButton: $<HTMLButtonElement>('download-button'),
    scanModelButton: $<HTMLButtonElement>('scan-model-button'),
    scanModelStatus: $('scan-model-status'),
    speechModelButton: $<HTMLButtonElement>('speech-model-button'),
    speechModelStatus: $('speech-model-status'),
    speechModelSize: document.querySelector<HTMLElement>('[data-model-size="speech-model"]'),
  };

  /** The speech model, once it's ready to speak. */
  let engine: SpeechEngine | undefined;
  let reading: Reading | undefined;
  let audio: GeneratedAudio | undefined;
  let audioUrl: string | undefined;
  let running: AbortController | undefined;

  const updateGenerateButton = () => {
    ui.generateButton.disabled = !engine || !reading?.segments.length;
  };

  /** Use a speech model, or none: without one, there are no voices to pick and audio can't be made. */
  const setEngine = (next: SpeechEngine | undefined) => {
    engine = next;
    const voices = next?.voices().map((voice) => new Option(voice.name, voice.id));
    ui.voiceSelect.replaceChildren(...(voices ?? [new Option('No voice downloaded', '')]));
    ui.voiceSelect.disabled = !next;
    updateGenerateButton();
  };
  setEngine(undefined);

  const showError = (message?: string) => {
    ui.error.textContent = message ?? '';
    ui.error.hidden = !message;
  };

  const speed = () => Number(ui.speedInput.value);

  /** Show how long the audio will be at the chosen speed. */
  const showAudioLength = () => {
    const seconds = reading ? estimateAudioSeconds(reading, speed()) : 0;
    ui.audioLength.hidden = !seconds;
    ui.audioLength.textContent = seconds ? `${formatLength(seconds)} of audio` : '';
  };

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

  /** Show an open file in the File card, or the file picker if there's none. */
  const setReading = (next: Reading | undefined) => {
    clearAudio();
    reading = next;
    const hasText = !!reading && reading.segments.length > 0;
    updateGenerateButton();
    showAudioLength();
    ui.filePicker.hidden = !!reading;
    ui.openFile.hidden = !reading;
    if (!reading) {
      ui.previewSegments.replaceChildren();
      return;
    }

    ui.fileName.textContent = reading.fileName;
    ui.nothingToRead.hidden = hasText;

    ui.previewSegments.replaceChildren(
      ...reading.segments.map((segment) => {
        const li = document.createElement('li');
        li.textContent = segment.text;
        li.dataset.segmentId = segment.id;
        return li;
      }),
    );
    ui.previewSegments.hidden = !hasText;
    ui.previewSegments.scrollTop = 0;
  };

  /** The model that reads scanned pages, once it's downloaded. */
  let scanFiles: ScanFiles | undefined;
  /** A file with scanned pages that couldn't be read without that model. It's opened again when the model is ready. */
  let waitingForScans: File | undefined;
  /** Stops opening a file that's still being read, so a slow one can't replace a newer choice. */
  let opening: AbortController | undefined;

  const stopOpening = () => {
    opening?.abort();
    opening = undefined;
    waitingForScans = undefined;
    ui.fileProgress.hidden = true;
  };

  /** Open a file. If it can't be read, the file already open stays. */
  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    stopOpening();
    showError();
    const { signal } = (opening = new AbortController());
    // Shown at once, moving with no end, until the reader can count pages.
    ui.fileProgress.hidden = false;
    ui.fileProgressText.textContent = `Opening ${file.name}`;
    ui.fileProgressBar.removeAttribute('value');
    try {
      const next = await extractDocument(file, {
        signal,
        scanFiles,
        onProgress: (done, total, stage) => {
          if (signal.aborted) return;
          ui.fileProgressText.textContent = `Reading ${stage === 'scan' ? 'scanned ' : ''}page ${done + 1} of ${total}`;
          ui.fileProgressBar.max = total;
          ui.fileProgressBar.value = done;
        },
      });
      if (signal.aborted) return;
      setReading(next);
      if (next.hasUnreadScans) {
        waitingForScans = file;
        showError('Some pages are scans and are left out for now. They will be read as soon as “Scanned pages” under Models has downloaded.');
      }
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ScanNeededError) waitingForScans = file;
      showError(err instanceof Error ? err.message : String(err));
    }
    ui.fileProgress.hidden = true;
  };
  ui.fileCancelButton.addEventListener('click', stopOpening);

  /** Show how a model is loading under Models. The "Try again" button appears only once it has failed. */
  const showModelState = (status: HTMLElement, retry: HTMLButtonElement, text: string, failed = false) => {
    status.textContent = text;
    retry.hidden = !failed;
  };
  const showScanModel = (text: string, failed = false) => showModelState(ui.scanModelStatus, ui.scanModelButton, text, failed);

  const downloadScanModel = async () => {
    showScanModel('Loading');
    try {
      scanFiles = await loadScanModel((fraction) => showScanModel(`Loading ${Math.round(fraction * 100)}%`));
      showScanModel('Ready');
      if (waitingForScans) void loadFile(waitingForScans);
    } catch (err) {
      showScanModel("Couldn't load", true);
      showError(err instanceof Error ? err.message : String(err));
    }
  };
  ui.scanModelButton.addEventListener('click', () => void downloadScanModel());
  void downloadScanModel();

  ui.fileInput.addEventListener('change', async () => {
    const file = ui.fileInput.files?.[0];
    // Forget the choice, so picking the same file again still counts as a change.
    ui.fileInput.value = '';
    const hadFocus = document.activeElement === ui.fileInput;
    await loadFile(file);
    // The picker is gone once a file is open; keep the keyboard in the same place.
    if (hadFocus && reading) ui.replaceButton.focus();
  });
  ui.replaceButton.addEventListener('click', () => ui.fileInput.click());
  ui.removeButton.addEventListener('click', () => {
    stopOpening();
    showError();
    setReading(undefined);
    ui.fileInput.focus();
  });

  // Drop a file anywhere on the page, not only on the File card.
  let dragDepth = 0;
  const markDropTarget = (over: boolean) => {
    for (const el of [ui.dropZone, ui.openFile]) el.toggleAttribute('data-over', over);
  };
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
  document.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    markDropTarget(true);
  });
  document.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) {
      dragDepth = 0;
      markDropTarget(false);
    }
  });
  document.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    markDropTarget(false);
    void loadFile(e.dataTransfer?.files[0]);
  });


  const showSpeed = () => {
    ui.speedOutput.textContent = `${speed().toFixed(1)}×`;
    showAudioLength();
  };
  // A browser may restore the slider's position when the page reloads.
  showSpeed();
  ui.speedInput.addEventListener('input', showSpeed);
  ui.speedInput.addEventListener('change', clearAudio);
  ui.voiceSelect.addEventListener('change', clearAudio);

  ui.listenForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!reading || !engine) return;
    const current = reading;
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
      updateGenerateButton();
      ui.cancelButton.hidden = true;
    }
  });

  ui.cancelButton.addEventListener('click', () => running?.abort());

  // The speech model downloads as the page opens. It runs on the GPU when the browser can use one, and
  // on the CPU otherwise: when there's no WebGPU, when the GPU fails to start the model, or when it
  // produces noise instead of speech, as some GPUs do. Noise is remembered, so a later visit doesn't
  // download the GPU's model again only to fall back.
  const GPU_NOISE_KEY = 'speech-gpu-noise';
  const remember = {
    get: (key: string) => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set: (key: string, value: string) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Without storage, the GPU is tried again on the next visit.
      }
    },
  };
  /** Set when the GPU failed during this visit; "Try again" then stays on the CPU. */
  let gpuFailed = false;
  let loadingSpeech = false;

  const showSpeechModel = (text: string, failed = false) => showModelState(ui.speechModelStatus, ui.speechModelButton, text, failed);

  const pickDevice = async (): Promise<Device> => {
    if (gpuFailed || remember.get(GPU_NOISE_KEY)) return 'wasm';
    return detectDevice();
  };

  const loadOn = (device: Device) => {
    if (ui.speechModelSize) ui.speechModelSize.textContent = ` · ${KOKORO_SIZE_MB[device]} MB`;
    showSpeechModel('Loading');
    return KokoroEngine.load(device, (fraction) => {
      if (fraction !== undefined) showSpeechModel(fraction < 1 ? `Loading ${Math.round(fraction * 100)}%` : 'Starting');
    });
  };

  const loadSpeechModel = async () => {
    if (loadingSpeech) return;
    loadingSpeech = true;
    showError();
    let device = await pickDevice();
    try {
      let loaded: KokoroEngine;
      try {
        loaded = await loadOn(device);
      } catch (err) {
        if (device !== 'webgpu') throw err;
        console.warn(`Speech model: falling back to the CPU. ${err instanceof Error ? err.message : String(err)}`);
        gpuFailed = true;
        if (err instanceof BadOutputError) remember.set(GPU_NOISE_KEY, '1');
        device = 'wasm';
        loaded = await loadOn(device);
      }
      setEngine(loaded);
      showSpeechModel('Ready');
    } catch (err) {
      showSpeechModel("Couldn't load", true);
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      loadingSpeech = false;
    }
  };

  ui.speechModelButton.addEventListener('click', () => void loadSpeechModel());
  void loadSpeechModel();

  const showOutput = (result: GeneratedAudio) => {
    audioUrl = URL.createObjectURL(wavBlob(result.chunks, result.sampleRate));
    ui.audioPlayer.src = audioUrl;
    ui.output.hidden = false;
  };

  ui.downloadButton.addEventListener('click', async () => {
    if (!reading || !audio) return;
    showError();
    const label = ui.downloadButton.textContent;
    ui.downloadButton.disabled = true;
    try {
      const file = await exportReading(ui.formatSelect.value, reading, audio, (fraction) => {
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
