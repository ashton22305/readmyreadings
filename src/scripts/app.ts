import { canMakeOpus, exportReading } from '../lib/export/formats';
import { wavBlob } from '../lib/export/wav';
import { extractDocument } from '../lib/extract';
import { ScanNeededError } from '../lib/extract/options';
import type { Reading } from '../lib/reading/types';
import type { SpeechEngine } from '../lib/tts/engine';
import { estimateAudioSeconds, generateAudio, type GeneratedAudio } from '../lib/tts/generate';
import { KokoroEngine } from '../lib/tts/kokoro';
import { KOKORO_SIZE_MB } from '../lib/tts/kokoro-protocol';
import { loadScanModel } from '../lib/scan/model';
import type { ScanFiles } from '../lib/scan/scan-protocol';
import type { Device } from '../lib/models/runtime';

/** An element of the page by its id, which has to be of the expected kind. */
function $<T extends HTMLElement>(id: string, kind: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw new Error(`Missing #${id}`);
  return el;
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
    error: $('error', HTMLDivElement),
    fileInput: $('file-input', HTMLInputElement),
    fileProgress: $('file-progress', HTMLElement),
    fileProgressText: $('file-progress-text', HTMLElement),
    fileProgressBar: $('file-progress-bar', HTMLProgressElement),
    fileCancelButton: $('file-cancel-button', HTMLButtonElement),
    filePicker: $('file-picker', HTMLElement),
    dropZone: $('drop-zone', HTMLLabelElement),
    openFile: $('open-file', HTMLElement),
    fileName: $('file-name', HTMLElement),
    replaceButton: $('replace-button', HTMLButtonElement),
    removeButton: $('remove-button', HTMLButtonElement),
    nothingToRead: $('nothing-to-read', HTMLElement),
    previewSegments: $('preview-segments', HTMLOListElement),
    listenForm: $('listen-form', HTMLFormElement),
    voiceSelect: $('voice-select', HTMLSelectElement),
    speedInput: $('speed-input', HTMLInputElement),
    speedOutput: $('speed-output', HTMLOutputElement),
    generateButton: $('generate-button', HTMLButtonElement),
    cancelButton: $('cancel-button', HTMLButtonElement),
    audioLength: $('audio-length', HTMLElement),
    progressArea: $('progress-area', HTMLElement),
    progressBar: $('progress-bar', HTMLProgressElement),
    progressText: $('progress-text', HTMLElement),
    output: $('output', HTMLElement),
    audioPlayer: $('audio-player', HTMLAudioElement),
    formatSelect: $('format-select', HTMLSelectElement),
    downloadButton: $('download-button', HTMLButtonElement),
    scanModelButton: $('scan-model-button', HTMLButtonElement),
    scanModelStatus: $('scan-model-status', HTMLElement),
    speechModelButton: $('speech-model-button', HTMLButtonElement),
    speechModelStatus: $('speech-model-status', HTMLElement),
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
    // Taking the source away doesn't stop audio that's playing, and the player is about to be hidden.
    ui.audioPlayer.pause();
    ui.audioPlayer.removeAttribute('src');
    ui.audioPlayer.load();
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
        showError(
          'Some pages are scans and are left out for now. They will be read as soon as “Scanned pages” under Models has downloaded.',
        );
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
  const showScanModel = (text: string, failed = false) => {
    showModelState(ui.scanModelStatus, ui.scanModelButton, text, failed);
  };

  const downloadScanModel = async () => {
    showScanModel('Loading');
    try {
      scanFiles = await loadScanModel((fraction) => {
        showScanModel(`Loading ${Math.round(fraction * 100)}%`);
      });
      showScanModel('Ready');
      if (waitingForScans) void loadFile(waitingForScans);
    } catch (err) {
      showScanModel("Couldn't load", true);
      console.error('Scan model:', err);
    }
  };
  ui.scanModelButton.addEventListener('click', () => void downloadScanModel());
  void downloadScanModel();

  const chooseFile = async () => {
    const file = ui.fileInput.files?.[0];
    // Forget the choice, so picking the same file again still counts as a change.
    ui.fileInput.value = '';
    const hadFocus = document.activeElement === ui.fileInput;
    await loadFile(file);
    // The picker is gone once a file is open; keep the keyboard in the same place.
    if (hadFocus && reading) ui.replaceButton.focus();
  };
  ui.fileInput.addEventListener('change', () => void chooseFile());
  ui.replaceButton.addEventListener('click', () => {
    ui.fileInput.click();
  });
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

  const createAudio = async () => {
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
  };
  ui.listenForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void createAudio();
  });

  ui.cancelButton.addEventListener('click', () => running?.abort());

  // The speech model loads as the page opens, on the CPU. The GPU path (WebGPU and the rewrite in
  // kokoro-patch.ts) is kept for later, but some GPUs give noise, so it's off for now.
  let loadingSpeech = false;

  const showSpeechModel = (text: string, failed = false) => {
    showModelState(ui.speechModelStatus, ui.speechModelButton, text, failed);
  };

  const loadSpeechModel = async () => {
    if (loadingSpeech) return;
    loadingSpeech = true;
    const device: Device = 'wasm';
    if (ui.speechModelSize) ui.speechModelSize.textContent = ` · ${KOKORO_SIZE_MB[device]} MB`;
    showSpeechModel('Loading');
    try {
      const loaded = await KokoroEngine.load(
        device,
        (fraction) => {
          if (fraction !== undefined)
            showSpeechModel(fraction < 1 ? `Loading ${Math.round(fraction * 100)}%` : 'Starting');
        },
        (error) => {
          setEngine(undefined);
          showSpeechModel('Stopped working', true);
          console.error('Speech model:', error);
        },
      );
      setEngine(loaded);
      showSpeechModel('Ready');
    } catch (err) {
      showSpeechModel("Couldn't load", true);
      console.error('Speech model:', err);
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

  // Not every browser can make Opus files (Firefox can't); don't offer it there.
  void canMakeOpus().then((ok) => {
    if (!ok) ui.formatSelect.querySelector('option[value="opus"]')?.remove();
  });

  const download = async () => {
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
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 10_000);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      ui.downloadButton.textContent = label;
      ui.downloadButton.disabled = false;
    }
  };
  ui.downloadButton.addEventListener('click', () => void download());
}
