/**
 * Faithful browser port of Simply Piano's real-time polyphonic piano recognition engine.
 * Source classes ported from decompiled APK:
 *   - xc/q.java  (MusicEngineFeatureExtractor: 16kHz, pre-emphasis 0.97, Hamming, 1024-pt FFT, hop 256)
 *   - xc/p.java  (JavaNmfRunner: beta-divergence NMF, beta=0.5, 20 multiplicative update iterations)
 *   - xc/a.java  (ActiveNotesDetector)
 *   - xc/s0.java (RetriggerTranscriber)
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteName(midi) {
  const name = NOTE_NAMES[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

export function noteNameToMidi(noteName) {
  const m = String(noteName).trim().match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!m) return null;
  const letterMap = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = letterMap[m[1].toUpperCase()];
  if (m[2] === '#') semitone += 1;
  else if (m[2] === 'b') semitone -= 1;
  const octave = parseInt(m[3], 10);
  return (octave + 1) * 12 + semitone;
}

/**
 * In-place radix-2 Cooley-Tukey FFT returning magnitude spectrum of length N/2 + 1.
 */
class FastFFT {
  constructor(size) {
    this.size = size;
    this.log2N = Math.round(Math.log2(size));
    this.real = new Float32Array(size);
    this.imag = new Float32Array(size);
    this.window = new Float32Array(size);
    this.magnitudes = new Float32Array((size >> 1) + 1);
    this.bitRev = new Uint16Array(size);
    this.cosTable = new Float32Array(size >> 1);
    this.sinTable = new Float32Array(size >> 1);

    // Hamming window (matches SuperpoweredFFTCalculator.a.HAMMING)
    for (let i = 0; i < size; i++) {
      this.window[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / size);
    }

    // Bit-reversal table
    for (let i = 0; i < size; i++) {
      let x = i;
      let r = 0;
      for (let b = 0; b < this.log2N; b++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.bitRev[i] = r;
    }

    // Twiddle factors
    for (let i = 0; i < size >> 1; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }
  }

  computeMagnitude(samples) {
    const N = this.size;
    const real = this.real;
    const imag = this.imag;
    const win = this.window;
    const bitRev = this.bitRev;

    for (let i = 0; i < N; i++) {
      real[bitRev[i]] = samples[i] * win[i];
      imag[bitRev[i]] = 0;
    }

    for (let len = 2; len <= N; len <<= 1) {
      const half = len >> 1;
      const step = N / len;
      for (let i = 0; i < N; i += len) {
        for (let j = 0; j < half; j++) {
          const tw = j * step;
          const wr = this.cosTable[tw];
          const wi = this.sinTable[tw];
          const idx1 = i + j;
          const idx2 = idx1 + half;
          const tr = wr * real[idx2] - wi * imag[idx2];
          const ti = wr * imag[idx2] + wi * real[idx2];
          real[idx2] = real[idx1] - tr;
          imag[idx2] = imag[idx1] - ti;
          real[idx1] += tr;
          imag[idx1] += ti;
        }
      }
    }

    const mag = this.magnitudes;
    const outLen = (N >> 1) + 1;
    for (let i = 0; i < outLen; i++) {
      const r = real[i];
      const im = imag[i];
      mag[i] = Math.sqrt(r * r + im * im);
    }
    return mag;
  }
}

/**
 * Beta-divergence NMF solver (beta = 0.5, 20 multiplicative updates)
 * Exact port of xc/p.java (JavaNmfRunner.java).
 */
export class NmfSolver {
  constructor(model) {
    this.startMidi = model.startMidi;
    this.numNotes = model.numNotes;
    this.startBin = model.startBin;
    this.numBins = model.numBins;
    this.K = model.wRows; // numNotes + 1 (last row = noise/residual)
    this.F = model.wCols; // numBins

    // Flatten W (K x F) into a single Float32Array for cache-friendly inner loops
    this.W = new Float32Array(this.K * this.F);
    for (let k = 0; k < this.K; k++) {
      const row = model.W_noRef[k];
      const offset = k * this.F;
      for (let f = 0; f < this.F; f++) {
        this.W[offset + f] = row[f];
      }
    }

    this.H_init = new Float32Array(model.H_init_noRef);
    this.H = new Float32Array(this.K);
    this.V_hat = new Float32Array(this.F);
    this.invPow = new Float32Array(this.F);
    this.vWeighted = new Float32Array(this.F);
    this.hatWeighted = new Float32Array(this.F);
  }

  /**
   * Solve V ≈ H * W for H (1 x K), where V is the slice of FFT magnitudes [startBin : startBin + numBins].
   */
  solve(spectrum, iterations = 20) {
    const K = this.K;
    const F = this.F;
    const W = this.W;
    const H = this.H;
    const V_hat = this.V_hat;
    const invPow = this.invPow;
    const vWeighted = this.vWeighted;
    const hatWeighted = this.hatWeighted;
    const startBin = this.startBin;

    H.set(this.H_init);

    for (let it = 0; it < iterations; it++) {
      // 1. V_hat = H * W
      V_hat.fill(0);
      for (let k = 0; k < K; k++) {
        const hk = H[k];
        if (hk === 0) continue;
        const off = k * F;
        for (let f = 0; f < F; f++) {
          V_hat[f] += hk * W[off + f];
        }
      }

      // 2. invPow = (V_hat + 1e-6)^(-1.5)
      //    vWeighted = invPow * V
      //    hatWeighted = invPow * V_hat
      for (let f = 0; f < F; f++) {
        const vh = V_hat[f] + 1e-6;
        const ip = Math.pow(vh, -1.5);
        invPow[f] = ip;
        vWeighted[f] = ip * spectrum[startBin + f];
        hatWeighted[f] = ip * V_hat[f];
      }

      // 3. H[k] *= (vWeighted . W[k]) / (hatWeighted . W[k])
      for (let k = 0; k < K; k++) {
        const off = k * F;
        let num = 0;
        let den = 0;
        for (let f = 0; f < F; f++) {
          const w = W[off + f];
          num += vWeighted[f] * w;
          den += hatWeighted[f] * w;
        }
        if (den > 1e-12) {
          H[k] *= num / den;
        }
      }
    }

    return H;
  }
}

/**
 * Note onset / sustain / off / retrigger state machine.
 * Port of xc/a.java (ActiveNotesDetector) + xc/s0.java (RetriggerTranscriber).
 */
export class RetriggerTranscriber {
  constructor(numNotes, startMidi, params = {}) {
    this.numNotes = numNotes;
    this.startMidi = startMidi;

    this.expectedThreshold = params.retriggerTranscriberExpectedThreshold ?? 2.0;
    this.unexpectedThreshold = params.retriggerTranscriberUnexpectedThresholdForPianoDetector ?? 7.0;
    this.noteOffThreshold = params.retriggerTranscriberNoteOffThreshold ?? 1.0;
    this.retriggerRatio = params.staticStageRetriggeringRatioThreshold ?? 2.0;
    this.peakFraction = params.fractionFromPeakRetriggerThreshold ?? 0.1;
    this.octaveFactor = params.octaveThresholdFactor ?? 0.25;
    this.polyphonicThresholds = params.polyphonicThresholds ?? [1.4, 2.25, 3.15, 4.1, 5.05, 6.0, 6.8, 7.5, 8.0];

    this.minFramesOn = 3;
    this.minFramesOff = 3;
    this.historyLen = 6;
    this.minRetriggerGap = 8;

    this.history = Array.from({ length: numNotes }, () => new Float32Array(this.historyLen));
    this.active = new Uint8Array(numNotes);
    this.framesSinceOn = new Int32Array(numNotes).fill(9999);
    this.peak = new Float32Array(numNotes);
    this.octaveScale = new Float32Array(numNotes).fill(1.0);
    this.expected = new Uint8Array(numNotes);
    this.events = new Int8Array(numNotes); // 0=off, 1=on/sustain, -1=retrigger
  }

  setExpectedMidis(midis) {
    this.expected.fill(0);
    for (const midi of midis) {
      const idx = midi - this.startMidi;
      if (idx >= 0 && idx < this.numNotes) {
        this.expected[idx] = 1;
      }
    }
  }

  process(activations, gainMultiplier = 1.0) {
    const N = this.numNotes;
    const H = this.historyLen;
    const events = this.events;
    events.fill(0);

    // Shift history left and append scaled activation
    for (let i = 0; i < N; i++) {
      const hist = this.history[i];
      for (let t = 0; t < H - 1; t++) {
        hist[t] = hist[t + 1];
      }
      hist[H - 1] = activations[i] * gainMultiplier;
    }

    for (let i = 0; i < N; i++) {
      const hist = this.history[i];
      const octIdx = i + 12;
      const octHist = octIdx < N ? this.history[octIdx] : null;
      const isExp = this.expected[i] === 1;

      if (this.active[i]) {
        this.framesSinceOn[i]++;
        const offThresh = this.noteOffThreshold * this.octaveScale[i];
        let allBelow = true;
        for (let t = H - this.minFramesOff; t < H; t++) {
          if (hist[t] >= offThresh) {
            allBelow = false;
            break;
          }
        }
        if (allBelow) {
          this.active[i] = 0;
          this.peak[i] = 0;
          this.octaveScale[i] = 1.0;
        } else {
          // Check retrigger
          let retriggered = false;
          if (this.framesSinceOn[i] >= this.minRetriggerGap) {
            const cur = octHist ? 0.5 * (hist[H - 1] + octHist[H - 1]) : hist[H - 1];
            if (cur > this.peak[i]) this.peak[i] = cur;
            let avgPrev = 0;
            for (let t = 0; t < H - 1; t++) {
              avgPrev += octHist ? 0.5 * (hist[t] + octHist[t]) : hist[t];
            }
            avgPrev /= H - 1;
            if (cur > this.peak[i] * this.peakFraction && cur > avgPrev * this.retriggerRatio) {
              this.framesSinceOn[i] = 0;
              retriggered = true;
            }
          }
          events[i] = retriggered ? -1 : 1;
        }
      } else {
        let onThresh = isExp ? this.expectedThreshold : this.unexpectedThreshold;
        // Octave suppression when upper octave is strong and note is expected
        if (isExp && octHist && this._isSustainedAbove(octHist, this.expectedThreshold)) {
          onThresh *= this.octaveFactor;
          this.octaveScale[i] = this.octaveFactor;
        }
        if (this._isSustainedAbove(hist, onThresh)) {
          this.active[i] = 1;
          this.framesSinceOn[i] = this.minFramesOn - 1;
          const cur = octHist ? 0.5 * (hist[H - 1] + octHist[H - 1]) : hist[H - 1];
          this.peak[i] = Math.max(this.peak[i], cur);
          events[i] = 1;
        }
      }
    }

    return events;
  }

  _isSustainedAbove(hist, threshold) {
    const H = this.historyLen;
    for (let t = H - this.minFramesOn; t < H; t++) {
      if (hist[t] <= threshold) return false;
    }
    return true;
  }

  reset() {
    for (const h of this.history) h.fill(0);
    this.active.fill(0);
    this.framesSinceOn.fill(9999);
    this.peak.fill(0);
    this.octaveScale.fill(1.0);
    this.events.fill(0);
  }
}

/**
 * Full real-time microphone listener wrapping Web Audio API -> 16kHz -> Pre-emphasis -> FFT -> NMF -> Transcriber.
 */
export class PianoAudioEngine {
  constructor(model, engineConfig, callbacks = {}) {
    this.model = model;
    this.engineConfig = engineConfig || {};
    this.callbacks = callbacks;

    this.targetSampleRate = 16000;
    this.fftSize = model.fftSize || 1024;
    this.hopSize = model.hopSize || 256;

    this.fft = new FastFFT(this.fftSize);
    this.nmf = new NmfSolver(model);
    this.transcriber = new RetriggerTranscriber(model.numNotes, model.startMidi, engineConfig);

    this.sensitivity = 1.0; // User-adjustable gain multiplier
    this.noiseGate = 0.008; // Ignore silent room noise floor
    this.ringBuffer = new Float32Array(this.fftSize * 4);
    this.ringWrite = 0;
    this.ringAvailable = 0;
    this.frameBuf = new Float32Array(this.fftSize);
    this.prevSample = 0;

    this.audioCtx = null;
    this.mediaStream = null;
    this.processorNode = null;
    this.sourceNode = null;
    this.isRunning = false;

    this.prevEvents = new Int8Array(model.numNotes);
    this.rmsLevel = 0;
    this.lastActivations = new Float32Array(model.numNotes);
    this.lastSpectrum = new Float32Array(model.numBins);
  }

  setExpectedMidis(midis) {
    this.transcriber.setExpectedMidis(midis);
  }

  setSensitivity(val) {
    this.sensitivity = Math.max(0.1, Math.min(8.0, val));
  }

  setNoiseGate(val) {
    this.noiseGate = Math.max(0, Math.min(0.15, val));
  }

  getModelInfo() {
    return {
      name: this.model.name,
      startMidi: this.model.startMidi,
      numNotes: this.model.numNotes,
      endMidi: this.model.startMidi + this.model.numNotes - 1,
    };
  }

  async start() {
    if (this.isRunning) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Trình duyệt không hỗ trợ truy cập Microphone.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(stream);
    const bufferSize = 2048;
    const processor = ctx.createScriptProcessor(bufferSize, 1, 1);

    const inputRate = ctx.sampleRate;
    const ratio = inputRate / this.targetSampleRate;
    let resamplePos = 0;

    processor.onaudioprocess = (ev) => {
      if (!this.isRunning) return;
      const input = ev.inputBuffer.getChannelData(0);

      // Compute RMS for UI meter
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
      this.rmsLevel = Math.sqrt(sumSq / input.length);

      // Linear downsample to 16 kHz mono + push to ring buffer
      while (resamplePos < input.length) {
        const idx = Math.floor(resamplePos);
        const frac = resamplePos - idx;
        const s0 = input[idx];
        const s1 = idx + 1 < input.length ? input[idx + 1] : s0;
        const sample = s0 + (s1 - s0) * frac;

        // Pre-emphasis filter: x[n] - 0.97 * x[n-1]
        const pre = sample - 0.97 * this.prevSample;
        this.prevSample = sample;

        this.ringBuffer[this.ringWrite] = pre;
        this.ringWrite = (this.ringWrite + 1) % this.ringBuffer.length;
        this.ringAvailable = Math.min(this.ringBuffer.length, this.ringAvailable + 1);

        resamplePos += ratio;
      }
      resamplePos -= input.length;

      // Process every hopSize samples
      while (this.ringAvailable >= this.fftSize) {
        this._processFrame();
        this.ringAvailable -= this.hopSize;
      }
    };

    source.connect(processor);
    // ScriptProcessor needs to be connected to destination to run, but keep silent
    const gainZero = ctx.createGain();
    gainZero.gain.value = 0;
    processor.connect(gainZero);
    gainZero.connect(ctx.destination);

    this.mediaStream = stream;
    this.audioCtx = ctx;
    this.sourceNode = source;
    this.processorNode = processor;
    this.gainZero = gainZero;
    this.isRunning = true;
    this.transcriber.reset();
    this.prevEvents.fill(0);
  }

  _processFrame() {
    const N = this.fftSize;
    const rbLen = this.ringBuffer.length;
    const startIdx = (this.ringWrite - this.ringAvailable + rbLen) % rbLen;

    for (let i = 0; i < N; i++) {
      this.frameBuf[i] = this.ringBuffer[(startIdx + i) % rbLen];
    }

    const mag = this.fft.computeMagnitude(this.frameBuf);

    // Save spectrum slice for visualization
    for (let f = 0; f < this.model.numBins; f++) {
      this.lastSpectrum[f] = mag[this.model.startBin + f];
    }

    // Run beta-NMF (exact Simply Piano algorithm), skip when below noise gate
    const aboveGate = this.rmsLevel >= this.noiseGate;
    let events;
    if (aboveGate) {
      const H = this.nmf.solve(mag, 20);
      for (let i = 0; i < this.model.numNotes; i++) {
        this.lastActivations[i] = H[i] * this.sensitivity;
      }
      events = this.transcriber.process(H, this.sensitivity);
    } else {
      for (let i = 0; i < this.model.numNotes; i++) {
        this.lastActivations[i] *= 0.65;
      }
      events = this.transcriber.process(this.lastActivations, 0);
    }
    const activeMidis = [];
    const noteOns = [];
    const noteOffs = [];

    for (let i = 0; i < events.length; i++) {
      const midi = this.model.startMidi + i;
      const cur = events[i];
      const prev = this.prevEvents[i];
      if (cur !== 0) activeMidis.push(midi);
      if ((cur === 1 && prev === 0) || cur === -1) {
        noteOns.push(midi);
      } else if (cur === 0 && prev !== 0) {
        noteOffs.push(midi);
      }
      this.prevEvents[i] = cur;
    }

    if (noteOns.length > 0 && this.callbacks.onNoteOn) {
      for (const m of noteOns) this.callbacks.onNoteOn(m, 'mic');
    }
    if (noteOffs.length > 0 && this.callbacks.onNoteOff) {
      for (const m of noteOffs) this.callbacks.onNoteOff(m, 'mic');
    }
    if (this.callbacks.onFrame) {
      this.callbacks.onFrame({
        rms: this.rmsLevel,
        activeMidis,
        activations: this.lastActivations,
        spectrum: this.lastSpectrum,
        startMidi: this.model.startMidi,
      });
    }
  }

  stop() {
    this.isRunning = false;
    if (this.processorNode) {
      this.processorNode.disconnect();
      this.processorNode = null;
    }
    if (this.gainZero) {
      this.gainZero.disconnect();
      this.gainZero = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.transcriber.reset();
    this.prevEvents.fill(0);
    this.rmsLevel = 0;
  }
}

/**
 * Web MIDI API listener for USB/Bluetooth digital pianos.
 */
export async function connectMidiInputs(callbacks = {}) {
  if (!navigator.requestMIDIAccess) {
    return { supported: false, inputs: [] };
  }
  const access = await navigator.requestMIDIAccess();
  const bindInputs = () => {
    const inputs = [];
    for (const input of access.inputs.values()) {
      inputs.push(input.name || 'MIDI Device');
      input.onmidimessage = (msg) => {
        const [status, note, velocity] = msg.data;
        const cmd = status & 0xf0;
        if (cmd === 0x90 && velocity > 0) {
          callbacks.onNoteOn?.(note, 'midi', velocity);
        } else if (cmd === 0x80 || (cmd === 0x90 && velocity === 0)) {
          callbacks.onNoteOff?.(note, 'midi');
        }
      };
    }
    return inputs;
  };
  const inputs = bindInputs();
  access.onstatechange = () => {
    const updated = bindInputs();
    callbacks.onDevicesChange?.(updated);
  };
  return { supported: true, inputs, access };
}
