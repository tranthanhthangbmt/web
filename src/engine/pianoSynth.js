/**
 * Warm acoustic-style Web Audio piano synthesizer with:
 *   - 3-partial harmonic string model (slightly detuned unison + overtones)
 *   - Subtle hammer strike noise transient
 *   - Generated room Convolution Reverb (0 KB external assets!)
 *   - Gentle master DynamicsCompressor to prevent chord clipping
 * Plus original Simply Piano SFX playback & synthesized backing beat/pad.
 */
export class PianoSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.reverbNode = null;
    this.reverbGain = null;
    this.noiseBuffer = null;
    this.activeVoices = new Map();
    this.sfxCache = new Map();
    this.sfxUrls = {
      tick: './public/sfx/tick.m4a',
      success: './public/sfx/success.m4a',
      star1: './public/sfx/star1.m4a',
      star2: './public/sfx/star2.m4a',
      star3: './public/sfx/star3.m4a',
      celebration: './public/sfx/course_celebration.m4a',
      confetti: './public/sfx/confetti.m4a',
      complete: './public/sfx/mini_journey_item_completion.m4a',
    };
  }

  _playSfx(name, volume = 0.7, rate = 1.0) {
    const url = this.sfxUrls[name];
    if (!url) return false;
    try {
      let audio = this.sfxCache.get(name);
      if (!audio) {
        audio = new Audio(url);
        audio.preload = 'auto';
        this.sfxCache.set(name, audio);
      }
      const clone = audio.cloneNode();
      clone.volume = volume;
      clone.playbackRate = rate;
      clone.play().catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  _ensureCtx() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Gentle master compressor + output gain
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.004;
      comp.release.value = 0.16;

      const master = ctx.createGain();
      master.gain.value = 0.85;
      comp.connect(master);
      master.connect(ctx.destination);
      this.masterGain = comp;

      // Subtle room convolution reverb (generated procedurally)
      const irLen = Math.floor(ctx.sampleRate * 1.45);
      const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = ir.getChannelData(ch);
        for (let i = 0; i < irLen; i++) {
          const decay = Math.pow(1 - i / irLen, 3.2);
          data[i] = (Math.random() * 2 - 1) * decay;
        }
      }
      const convolver = ctx.createConvolver();
      convolver.buffer = ir;
      const revGain = ctx.createGain();
      revGain.gain.value = 0.22;
      convolver.connect(revGain);
      revGain.connect(comp);
      this.reverbNode = convolver;
      this.reverbGain = revGain;

      // Short noise burst buffer for piano hammer attack
      const nLen = Math.floor(ctx.sampleRate * 0.035);
      const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
      const nData = nBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) {
        nData[i] = (Math.random() * 2 - 1) * (1 - i / nLen);
      }
      this.noiseBuffer = nBuf;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  playNote(midi, durationSec = 1.0, gainLevel = 0.28) {
    const ctx = this._ensureCtx();
    const now = ctx.currentTime;
    const freq = this.midiToFreq(midi);
    const dur = Math.max(0.28, durationSec);
    // Higher notes decay naturally faster than bass notes
    const naturalDecay = dur * (midi < 48 ? 1.55 : midi > 72 ? 0.8 : 1.15);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const bright = Math.min(6200, Math.max(1100, freq * (midi < 55 ? 8.5 : 5.5)));
    filter.frequency.setValueAtTime(bright, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(380, freq * 1.45), now + naturalDecay);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gainLevel, now + 0.008);
    env.gain.exponentialRampToValueAtTime(gainLevel * 0.55, now + 0.12);
    env.gain.exponentialRampToValueAtTime(0.0008, now + naturalDecay);

    // Unison fundamental pair (slight detune for warm acoustic piano body)
    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 1.0018, now);
    const g2 = ctx.createGain();
    g2.gain.value = 0.42;

    // 2nd & 3rd harmonics
    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 2.002, now);
    const g3 = ctx.createGain();
    g3.gain.setValueAtTime(0.22, now);
    g3.gain.exponentialRampToValueAtTime(0.015, now + Math.min(naturalDecay, 0.55));

    // Subtle hammer strike transient
    const hammer = ctx.createBufferSource();
    hammer.buffer = this.noiseBuffer;
    const hFilter = ctx.createBiquadFilter();
    hFilter.type = 'bandpass';
    hFilter.frequency.value = Math.min(3500, Math.max(650, freq * 3.2));
    hFilter.Q.value = 1.6;
    const hGain = ctx.createGain();
    hGain.gain.value = gainLevel * 0.24;

    osc1.connect(filter);
    osc2.connect(g2); g2.connect(filter);
    osc3.connect(g3); g3.connect(filter);
    hammer.connect(hFilter); hFilter.connect(hGain); hGain.connect(filter);

    filter.connect(env);
    env.connect(this.masterGain);
    env.connect(this.reverbNode);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    hammer.start(now);
    const stopAt = now + naturalDecay + 0.06;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(stopAt);

    this.activeVoices.set(midi, { env });
    setTimeout(() => {
      if (this.activeVoices.get(midi)?.env === env) {
        this.activeVoices.delete(midi);
      }
    }, (naturalDecay + 0.12) * 1000);
  }

  playClick(accent = false) {
    if (this._playSfx('tick', accent ? 0.85 : 0.45, accent ? 1.25 : 0.95)) {
      return;
    }
    const ctx = this._ensureCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1280 : 880, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 640 : 440, now + 0.045);
    gain.gain.setValueAtTime(accent ? 0.24 : 0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playDrumBeat(beatIdx = 0, beatsPerBar = 4, vol = 0.25) {
    const ctx = this._ensureCtx();
    const now = ctx.currentTime;
    const isDownbeat = beatIdx === 0;
    const isBackbeat = beatsPerBar >= 4 && beatIdx === 2;

    if (isDownbeat || isBackbeat) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(isDownbeat ? 115 : 95, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      gain.gain.setValueAtTime((isDownbeat ? 0.22 : 0.14) * vol * 2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.17);
    } else {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(4200, now);
      gain.gain.setValueAtTime(0.03 * vol * 2, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.035);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.04);
    }
  }

  playPadChord(midis, durationSec = 1.4, vol = 0.14) {
    if (!midis || !midis.length) return;
    const ctx = this._ensureCtx();
    const now = ctx.currentTime;
    const perNote = vol / Math.max(1, Math.sqrt(midis.length));

    for (const midi of midis) {
      const freq = this.midiToFreq(midi);
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(900, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(perNote, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + durationSec);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      gain.connect(this.reverbNode);
      osc.start(now);
      osc.stop(now + durationSec + 0.05);
    }
  }

  playCelebration(accuracy = 100) {
    if (accuracy >= 90) {
      this._playSfx('celebration', 0.65);
    } else {
      this._playSfx('success', 0.65);
    }
    const stars = accuracy >= 90 ? 3 : accuracy >= 70 ? 2 : 1;
    for (let i = 1; i <= stars; i++) {
      setTimeout(() => this._playSfx(`star${i}`, 0.55), i * 260);
    }
  }
}
