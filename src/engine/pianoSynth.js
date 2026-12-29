/**
 * Lightweight polyphonic Web Audio piano synthesizer for virtual keys & song preview.
 */
export class PianoSynth {
  constructor() {
    this.ctx = null;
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
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  playNote(midi, durationSec = 0.9, gainLevel = 0.28) {
    const ctx = this._ensureCtx();
    const now = ctx.currentTime;
    const freq = this.midiToFreq(midi);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, now);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.18, now);
    overtoneGain.gain.exponentialRampToValueAtTime(0.01, now + Math.min(durationSec, 0.5));

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(freq * 6, 4800), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.8, 300), now + durationSec);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + durationSec);

    osc1.connect(filter);
    osc2.connect(overtoneGain);
    overtoneGain.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + durationSec + 0.05);
    osc2.stop(now + durationSec + 0.05);

    this.activeVoices.set(midi, { osc1, osc2, gain });
    setTimeout(() => {
      if (this.activeVoices.get(midi)?.gain === gain) {
        this.activeVoices.delete(midi);
      }
    }, (durationSec + 0.1) * 1000);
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
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /** Soft kick/hi-hat groove hit for synthesized backing track */
  playDrumBeat(beatIdx = 0, beatsPerBar = 4, vol = 0.25) {
    const ctx = this._ensureCtx();
    const now = ctx.currentTime;
    const isDownbeat = beatIdx === 0;
    const isBackbeat = beatsPerBar >= 4 && beatIdx === 2;

    if (isDownbeat || isBackbeat) {
      // Soft kick / bass thump
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(isDownbeat ? 115 : 95, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      gain.gain.setValueAtTime((isDownbeat ? 0.22 : 0.14) * vol * 2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    } else {
      // Soft shaker / hi-hat tick
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(4200, now);
      gain.gain.setValueAtTime(0.03 * vol * 2, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    }
  }

  /** Pleasant warm chord pad for auto-accompaniment */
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
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec + 0.05);
    }
  }

  /** Celebratory original SFX (star1/2/3 + success/course_celebration) */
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
