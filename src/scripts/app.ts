import { exportReading } from '../lib/export/formats';
import { wavBlob } from '../lib/export/wav';
import { extractDocument } from '../lib/extract';
import { ScanNeededError } from '../lib/extract/options';
import type { Reading } from '../lib/reading/types';
import type { SpeechEngine } from '../lib/tts/engine';
import { estimateAudioSeconds, generateAudio, type GeneratedAudio } from '../lib/tts/generate';
import { BadOutputError, KokoroEngine } from '../lib/tts/kokoro';
import { KOKORO_SIZE_MB, kokoroFileUrls, MODEL_CACHE } from '../lib/tts/kokoro-protocol';
import { isScanModelCached, loadScanModel } from '../lib/scan/model';
import type { ScanFiles } from '../lib/scan/scan-protocol';
import { allCached, detectDevice, type Device } from '../lib/models/runtime';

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
    speechModelButton: document.querySelector<HTMLButtonElement>('[data-model-id="speech-model"]'),
    speechModelSize: document.querySelector<HTMLElement>('[data-model-size="speech-model"]'),
    speechDeviceRadios: [...document.querySelectorAll<HTMLInputElement>('[data-model-device="speech-model"] input')],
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
    try {
      const next = await extractDocument(file, {
        signal,
        scanFiles,
        onProgress: (done, total) => {
          if (signal.aborted) return;
          ui.fileProgress.hidden = false;
          ui.fileProgressText.textContent = `Reading scanned page ${done + 1} of ${total}`;
          ui.fileProgressBar.max = total;
          ui.fileProgressBar.value = done;
        },
      });
      if (signal.aborted) return;
      setReading(next);
      if (next.hasUnreadScans) {
        waitingForScans = file;
        showError('Some pages are scans and were left out. Download “Scanned pages” under Models to read them.');
      }
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ScanNeededError) waitingForScans = file;
      showError(err instanceof Error ? err.message : String(err));
    }
    ui.fileProgress.hidden = true;
  };
  ui.fileCancelButton.addEventListener('click', stopOpening);

  const downloadScanModel = async () => {
    ui.scanModelButton.disabled = true;
    ui.scanModelButton.textContent = 'Downloading';
    try {
      scanFiles = await loadScanModel((fraction) => {
        ui.scanModelButton.textContent = `Downloading ${Math.round(fraction * 100)}%`;
      });
      ui.scanModelButton.textContent = 'Ready';
      if (waitingForScans) void loadFile(waitingForScans);
    } catch (err) {
      ui.scanModelButton.disabled = false;
      ui.scanModelButton.textContent = 'Try again';
      showError(err instanceof Error ? err.message : String(err));
    }
  };
  ui.scanModelButton.addEventListener('click', () => void downloadScanModel());
  void isScanModelCached().then((cached) => {
    if (cached && !ui.scanModelButton.disabled) void downloadScanModel();
  });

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

  // The speech model: download it on request, or start it straight away if the browser already has it.
  // It runs on the CPU unless the user switches it to the GPU; on WebGPU some GPUs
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
        setEngine(loaded);
        clearAudio();
        setModelButton('Ready', true);
      } catch (err) {
        if (loadId !== speechLoadId) return;
        loadingSpeech = undefined;
        if (err instanceof BadOutputError && speechDevice === 'webgpu') {
          disableGpu('The GPU produced noise instead of speech on this device.');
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
    setEngine(undefined);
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
