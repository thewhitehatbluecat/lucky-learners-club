/**
 * Pure Web Audio 16 kHz mono PCM16 WAV recorder.
 * Works consistently across macOS WKWebView, Safari, Chrome, and Firefox
 * without depending on MediaRecorder codec availability.
 */

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds >= 0 ? Math.floor(totalSeconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number
): Float32Array {
  if (
    !Number.isFinite(inputSampleRate) ||
    !Number.isFinite(outputSampleRate) ||
    outputSampleRate <= 0 ||
    outputSampleRate >= inputSampleRate
  ) {
    return buffer;
  }
  const ratio = inputSampleRate / outputSampleRate;
  const newLength = Math.max(1, Math.round(buffer.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(buffer.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += buffer[i];
      count += 1;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function encodePcm16Wav(samples: Float32Array, sampleRate = 16000): ArrayBuffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

export interface RecorderCallbacks {
  onLevel?: (level: number) => void;
  onElapsed?: (seconds: number) => void;
}

export class InHouseAudioRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private inputSampleRate = 48000;
  private readonly targetSampleRate = 16000;
  private paused = false;
  private active = false;
  private elapsedMs = 0;
  private lastTickAt = 0;
  private timerId: number | null = null;
  private callbacks: RecorderCallbacks;

  constructor(callbacks: RecorderCallbacks = {}) {
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone recording is not supported in this browser environment.");
    }
    this.chunks = [];
    this.totalSamples = 0;
    this.elapsedMs = 0;
    this.paused = false;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.stream = stream;

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtxCtor();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    this.audioCtx = ctx;
    this.inputSampleRate = ctx.sampleRate || 48000;

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      if (!this.active || this.paused) {
        this.callbacks.onLevel?.(0);
        return;
      }
      const input = ev.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, input.length));
      this.callbacks.onLevel?.(Math.min(1, rms * 5.2));

      const downsampled = downsampleBuffer(input, this.inputSampleRate, this.targetSampleRate);
      const copy = new Float32Array(downsampled.length);
      copy.set(downsampled);
      this.chunks.push(copy);
      this.totalSamples += copy.length;
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.sourceNode = source;
    this.processorNode = processor;
    this.silentGain = silentGain;
    this.active = true;
    this.lastTickAt = performance.now();

    this.timerId = window.setInterval(() => {
      if (!this.active || this.paused) return;
      const now = performance.now();
      this.elapsedMs += Math.max(0, now - this.lastTickAt);
      this.lastTickAt = now;
      this.callbacks.onElapsed?.(Math.floor(this.elapsedMs / 1000));
    }, 250);
  }

  pause(): void {
    if (!this.active || this.paused) return;
    const now = performance.now();
    this.elapsedMs += Math.max(0, now - this.lastTickAt);
    this.paused = true;
    this.callbacks.onLevel?.(0);
  }

  resume(): void {
    if (!this.active || !this.paused) return;
    this.paused = false;
    this.lastTickAt = performance.now();
  }

  isPaused(): boolean {
    return this.paused;
  }

  async stop(): Promise<{ blob: Blob; durationSec: number }> {
    if (!this.paused && this.active) {
      this.elapsedMs += Math.max(0, performance.now() - this.lastTickAt);
    }
    const durationSec = Math.max(1, Math.round(this.elapsedMs / 1000));
    const merged = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }

    await this.teardown();

    const wavBuffer = encodePcm16Wav(merged, this.targetSampleRate);
    return {
      blob: new Blob([wavBuffer], { type: "audio/wav" }),
      durationSec,
    };
  }

  async cancel(): Promise<void> {
    this.chunks = [];
    this.totalSamples = 0;
    await this.teardown();
  }

  private async teardown(): Promise<void> {
    this.active = false;
    this.paused = false;
    this.callbacks.onLevel?.(0);

    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      this.processorNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    this.processorNode = null;
    this.sourceNode = null;
    this.silentGain = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      await ctx.close().catch(() => {});
    }
  }
}
