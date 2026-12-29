import {
  PianoAudioEngine,
  connectMidiInputs,
  midiToNoteName,
} from './engine/musicEngine.js';
import { buildPlayableSteps } from './engine/melodyParser.js';
import { PianoSynth } from './engine/pianoSynth.js';
import { renderSheetMusic, getBeatsPerBar } from './engine/sheetRenderer.js';
import { parseMidiArrayBuffer } from './engine/midiParser.js';

const START_MIDI = 33; // A1
const END_MIDI = 88;   // E6
const NUM_NOTES = END_MIDI - START_MIDI + 1; // 56 notes
const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

// Base computer keyboard mapping (relative to octaveOffset * 12)
const BASE_KEY_MAP = {
  KeyZ: 48, KeyX: 50, KeyC: 52, KeyV: 53, KeyB: 55, KeyN: 57, KeyM: 59,
  KeyA: 60, KeyW: 61, KeyS: 62, KeyE: 63, KeyD: 64,
  KeyF: 65, KeyT: 66, KeyG: 67, KeyY: 68, KeyH: 69, KeyU: 70, KeyJ: 71,
  KeyK: 72, KeyO: 73, KeyL: 74, KeyP: 75, Semicolon: 76,
};

const STORAGE_KEY_FAVS = 'pianoweb_favorites_v1';
const STORAGE_KEY_SCORES = 'pianoweb_best_scores_v1';

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

const state = {
  nmfModel: null,
  engineConfig: null,
  audioEngine: null,
  synth: new PianoSynth(),

  courses: [],
  courseJourneys: {},
  selectedCourse: null,
  songsIndex: [],
  songsPlayable: null,
  bgmMap: {},
  midiMap: {},
  mutopiaList: [],
  levelsIndex: [],
  levelShards: new Map(),

  favorites: loadJsonStorage(STORAGE_KEY_FAVS, []), // [{ kind, id, title, sub, shard? }]
  bestScores: loadJsonStorage(STORAGE_KEY_SCORES, {}), // id -> accuracy %

  tab: 'songs',
  filter: 'all',
  levelFilter: 'all',
  query: '',

  currentItem: null,
  currentStageIdx: 0,
  allStepsRaw: [],
  stepIdx: 0,
  hitMidisInStep: new Set(),
  combo: 0,
  maxCombo: 0,
  hits: 0,
  wrongNotes: 0,
  attempts: 0,
  sessionStartTs: 0,

  tempoScale: 1.0,
  practiceHand: 'both',
  octaveOffset: 0,
  loopState: 0, // 0=off, 1=A marked, 2=A-B active
  loopRange: null, // { startStep, endStep }

  metronomeOn: false,
  metronomeTimer: null,
  metronomeBeatIdx: 0,

  bgmOn: false,
  bgmTimer: null,
  bgmBeatIdx: 0,
  customBgmAudio: null,
  customBgmName: '',

  isPreviewing: false,
  previewBeat: 0,
  previewLastTs: 0,
  previewPlayedIdx: -1,
  lastPlayedBeatFloor: -1,
  bgmOffsetSec: 0,

  viewMode: 'sheet',
  hitFlash: 0,
  displayBeat: 0,

  activeKeys: new Map(),
  keyElements: new Map(),
  keyCenters: new Map(),
  lastActivations: new Float32Array(NUM_NOTES),
  rms: 0,
  micOn: false,
  toastTimer: null,
};

const el = {
  btnMic: document.getElementById('btnMic'),
  micLabel: document.getElementById('micLabel'),
  rmsBar: document.getElementById('rmsBar'),
  sensSlider: document.getElementById('sensSlider'),
  sensVal: document.getElementById('sensVal'),
  modelSelect: document.getElementById('modelSelect'),
  btnMidi: document.getElementById('btnMidi'),
  btnMobileOpts: document.getElementById('btnMobileOpts'),
  btnSidebar: document.getElementById('btnSidebar'),
  btnCloseSidebar: document.getElementById('btnCloseSidebar'),
  sidebar: document.getElementById('sidebar'),
  libraryList: document.getElementById('libraryList'),
  searchInput: document.getElementById('searchInput'),
  levelFilter: document.getElementById('levelFilter'),
  filterRow: document.getElementById('filterRow'),
  chipBgm: document.getElementById('chipBgm'),
  chipMutopia: document.getElementById('chipMutopia'),
  detectedNotes: document.getElementById('detectedNotes'),

  btnFav: document.getElementById('btnFav'),
  songTitle: document.getElementById('songTitle'),
  songMeta: document.getElementById('songMeta'),
  btnPrevStep: document.getElementById('btnPrevStep'),
  btnNextStep: document.getElementById('btnNextStep'),
  btnLoop: document.getElementById('btnLoop'),
  btnBgm: document.getElementById('btnBgm'),
  btnBgmFile: document.getElementById('btnBgmFile'),
  bgmFileInput: document.getElementById('bgmFileInput'),
  btnMidiFile: document.getElementById('btnMidiFile'),
  midiFileInput: document.getElementById('midiFileInput'),
  btnDownloadMidi: document.getElementById('btnDownloadMidi'),
  btnMetronome: document.getElementById('btnMetronome'),
  btnViewMode: document.getElementById('btnViewMode'),
  btnPlayPreview: document.getElementById('btnPlayPreview'),
  btnRestart: document.getElementById('btnRestart'),

  tempoSlider: document.getElementById('tempoSlider'),
  tempoVal: document.getElementById('tempoVal'),
  handSelect: document.getElementById('handSelect'),
  chkWaitMode: document.getElementById('chkWaitMode'),
  chkNoteNames: document.getElementById('chkNoteNames'),
  chkKeyHints: document.getElementById('chkKeyHints'),
  chkVisualizer: document.getElementById('chkVisualizer'),
  btnOctDown: document.getElementById('btnOctDown'),
  btnOctUp: document.getElementById('btnOctUp'),
  octVal: document.getElementById('octVal'),

  stagePills: document.getElementById('stagePills'),
  hudStrip: document.getElementById('hudStrip'),
  hudTarget: document.getElementById('hudTarget'),
  hudProgress: document.getElementById('hudProgress'),
  hudCombo: document.getElementById('hudCombo'),
  hudAccuracy: document.getElementById('hudAccuracy'),
  hudBpm: document.getElementById('hudBpm'),
  rollCanvas: document.getElementById('rollCanvas'),
  nmfCanvas: document.getElementById('nmfCanvas'),
  nmfStrip: document.getElementById('nmfStrip'),
  piano: document.getElementById('piano'),
  toast: document.getElementById('toast'),

  summaryOverlay: document.getElementById('summaryOverlay'),
  summaryTitle: document.getElementById('summaryTitle'),
  sumAcc: document.getElementById('sumAcc'),
  sumCombo: document.getElementById('sumCombo'),
  sumWrong: document.getElementById('sumWrong'),
  sumTime: document.getElementById('sumTime'),
  btnSumReplay: document.getElementById('btnSumReplay'),
  btnSumNext: document.getElementById('btnSumNext'),
  btnSumClose: document.getElementById('btnSumClose'),
};

function showToast(msg, ms = 2200) {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, ms);
}

function getEffectiveBpm() {
  const base = state.currentItem?.bpm || 90;
  return Math.max(30, Math.round(base * state.tempoScale));
}

// ---------------------------------------------------------------------------
// Favorites & Progress
// ---------------------------------------------------------------------------
function isFavorite(id) {
  return state.favorites.some((f) => f.id === id);
}

function updateFavButton() {
  if (!state.currentItem) {
    el.btnFav.disabled = true;
    el.btnFav.textContent = '☆';
    return;
  }
  el.btnFav.disabled = false;
  el.btnFav.textContent = isFavorite(state.currentItem.id) ? '★' : '☆';
}

function toggleFavoriteCurrent() {
  if (!state.currentItem) return;
  const { id, kind, title, artist, shard } = state.currentItem;
  if (isFavorite(id)) {
    state.favorites = state.favorites.filter((f) => f.id !== id);
    showToast('Đã bỏ khỏi Yêu thích');
  } else {
    state.favorites.unshift({
      kind,
      id,
      title,
      sub: artist || (kind === 'level' ? 'Level luyện tập' : 'Simply Piano'),
      shard,
    });
    showToast('Đã thêm vào ⭐ Yêu thích');
  }
  saveJsonStorage(STORAGE_KEY_FAVS, state.favorites);
  updateFavButton();
  if (state.tab === 'favorites') renderLibraryList();
}

function recordBestScore(id, acc) {
  const prev = state.bestScores[id] ?? 0;
  if (acc >= prev) {
    state.bestScores[id] = acc;
    saveJsonStorage(STORAGE_KEY_SCORES, state.bestScores);
  }
}

// ---------------------------------------------------------------------------
// Metronome
// ---------------------------------------------------------------------------
function restartMetronomeTimer() {
  if (state.metronomeTimer) {
    clearInterval(state.metronomeTimer);
    state.metronomeTimer = null;
  }
  if (!state.metronomeOn) return;
  const bpm = getEffectiveBpm();
  const beatsPerBar = getBeatsPerBar(state.currentItem?.timeSignature || '4/4');
  const intervalMs = Math.max(200, Math.round(60000 / bpm));
  state.metronomeBeatIdx = 0;
  state.synth.playClick(true);
  state.metronomeTimer = setInterval(() => {
    state.metronomeBeatIdx = (state.metronomeBeatIdx + 1) % Math.max(1, Math.round(beatsPerBar));
    state.synth.playClick(state.metronomeBeatIdx === 0);
  }, intervalMs);
}

// ---------------------------------------------------------------------------
// Synthesized Backing Track (beat + opposite-hand pad) & Local MP3/M4A BGM
// ---------------------------------------------------------------------------
function restartBgmTimer() {
  if (state.bgmTimer) {
    clearInterval(state.bgmTimer);
    state.bgmTimer = null;
  }
  if (!state.customBgmAudio) return;
  state.customBgmAudio.playbackRate = state.tempoScale;
  if (state.bgmOn && state.isPreviewing) {
    const targetSec = Math.max(0, getCurrentAudioTimeSec());
    try {
      if (Math.abs(state.customBgmAudio.currentTime - targetSec) > 0.25) {
        state.customBgmAudio.currentTime = targetSec;
      }
    } catch {}
    state.customBgmAudio.play().catch(() => {});
  } else {
    state.customBgmAudio.pause();
  }
}

function getCurrentAudioTimeSec() {
  const baseBpm = state.currentItem?.bpm || 90;
  const beat = state.isPreviewing ? state.previewBeat : (getCurrentStep()?.beatStart || 0);
  return (beat / (baseBpm / 60)) + state.bgmOffsetSec;
}

function syncBgmAudioToCurrentBeat() {
  if (!state.customBgmAudio) return;
  const targetSec = Math.max(0, getCurrentAudioTimeSec());
  try {
    state.customBgmAudio.currentTime = targetSec;
  } catch {}
}

function playAccompanimentForCurrentStep() {
  if (!state.bgmOn || state.customBgmAudio || !state.currentItem) return;
  const step = getCurrentStep();
  if (!step) return;
  // When practicing one hand, softly play the opposite hand's notes at this beat
  const oppHand = state.practiceHand === 'right' ? 'leftEvents' : state.practiceHand === 'left' ? 'rightEvents' : null;
  if (oppHand && state.currentItem[oppHand]?.length) {
    const match = state.currentItem[oppHand].find((ev) => Math.abs(ev.beatStart - step.beatStart) < 0.25);
    if (match) {
      state.synth.playPadChord(match.midis, 1.3, 0.16);
      return;
    }
  }
  // Otherwise play a gentle low-octave pad based on the lowest note of the step
  const bassMidi = Math.min(...step.midis) - 12;
  if (bassMidi >= 33) {
    state.synth.playPadChord([bassMidi], 1.1, 0.12);
  }
}

// ---------------------------------------------------------------------------
// Piano Keyboard UI
// ---------------------------------------------------------------------------
function buildKeyboard() {
  el.piano.innerHTML = '';
  state.keyElements.clear();
  state.keyCenters.clear();

  const whites = [];
  for (let m = START_MIDI; m <= END_MIDI; m++) {
    if (!BLACK_SEMITONES.has(m % 12)) whites.push(m);
  }
  const whiteW = 100 / whites.length;

  whites.forEach((midi, idx) => {
    const key = document.createElement('div');
    key.className = 'key-white';
    key.dataset.midi = midi;
    const isC = midi % 12 === 0;
    key.textContent = midi === 60 ? 'C' : isC ? midiToNoteName(midi) : '';
    if (midi === 60) key.classList.add('middle-c');
    bindKeyPointer(key, midi);
    el.piano.appendChild(key);
    state.keyElements.set(midi, key);
    state.keyCenters.set(midi, { x: (idx + 0.5) / whites.length, w: 1 / whites.length, isBlack: false });
  });

  let whiteIdx = -1;
  for (let m = START_MIDI; m <= END_MIDI; m++) {
    if (!BLACK_SEMITONES.has(m % 12)) {
      whiteIdx++;
      continue;
    }
    const key = document.createElement('div');
    key.className = 'key-black';
    key.dataset.midi = m;
    const bw = whiteW * 0.64;
    const leftPct = (whiteIdx + 1) * whiteW - bw / 2;
    key.style.width = `${bw}%`;
    key.style.left = `${leftPct}%`;
    bindKeyPointer(key, m);
    el.piano.appendChild(key);
    state.keyElements.set(m, key);
    state.keyCenters.set(m, { x: (leftPct + bw / 2) / 100, w: bw / 100, isBlack: true });
  }
}

function bindKeyPointer(node, midi) {
  node.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    state.synth.playNote(midi, 0.9);
    handleNoteOn(midi, 'ui');
  });
  node.addEventListener('pointerup', () => handleNoteOff(midi, 'ui'));
  node.addEventListener('pointerleave', () => handleNoteOff(midi, 'ui'));
}

function updateKeyboardClasses() {
  const showHints = el.chkKeyHints.checked;
  const curStep = getCurrentStep();
  const targetRight = new Set();
  const targetLeft = new Set();
  if (showHints && curStep) {
    for (let i = 0; i < curStep.midis.length; i++) {
      const m = curStep.midis[i];
      if (!state.hitMidisInStep.has(m)) {
        if (curStep.hands[i] === 'left') targetLeft.add(m);
        else targetRight.add(m);
      }
    }
  }

  for (const [midi, node] of state.keyElements.entries()) {
    const act = state.activeKeys.get(midi);
    node.classList.toggle('active', Boolean(act && !act.isWrong));
    node.classList.toggle('wrong', Boolean(act && act.isWrong));
    node.classList.toggle('target', targetRight.has(midi));
    node.classList.toggle('target-left', targetLeft.has(midi));
  }
}

// ---------------------------------------------------------------------------
// Hand Filtering & Step Helpers
// ---------------------------------------------------------------------------
function applyHandFilterToCurrent() {
  if (!state.currentItem) return;
  const hand = state.practiceHand;
  const hasRight = state.currentItem.rightAll?.length > 0;
  const hasLeft = state.currentItem.leftAll?.length > 0;

  if (hand === 'both' || !hasRight || !hasLeft) {
    state.currentItem.steps = state.allStepsRaw;
  } else {
    state.currentItem.steps = state.allStepsRaw
      .map((s) => {
        const midis = [];
        const noteNames = [];
        const hands = [];
        for (let i = 0; i < s.midis.length; i++) {
          if (s.hands[i] === hand) {
            midis.push(s.midis[i]);
            noteNames.push(s.noteNames[i]);
            hands.push(s.hands[i]);
          }
        }
        if (!midis.length) return null;
        return { ...s, midis, noteNames, hands };
      })
      .filter(Boolean);
  }
  state.stepIdx = 0;
  state.hitMidisInStep.clear();
  state.loopState = 0;
  state.loopRange = null;
  updateLoopButton();
  updateHud();
  updateKeyboardClasses();
  syncExpectedToEngine();
}

function getCurrentStep() {
  if (!state.currentItem || !state.currentItem.steps) return null;
  return state.currentItem.steps[state.stepIdx] || null;
}

function syncExpectedToEngine() {
  if (!state.audioEngine) return;
  const step = getCurrentStep();
  state.audioEngine.setExpectedMidis(step ? step.midis : []);
}

function resetPracticeStats() {
  state.stepIdx = 0;
  state.displayBeat = 0;
  state.hitMidisInStep.clear();
  state.combo = 0;
  state.maxCombo = 0;
  state.hits = 0;
  state.wrongNotes = 0;
  state.attempts = 0;
  state.sessionStartTs = Date.now();
  state.previewBeat = 0;
  state.lastPlayedBeatFloor = -1;
  syncBgmAudioToCurrentBeat();
  el.summaryOverlay.hidden = true;
}

function stepBy(delta) {
  if (!state.currentItem?.steps?.length) return;
  state.stepIdx = Math.max(0, Math.min(state.currentItem.steps.length - 1, state.stepIdx + delta));
  state.hitMidisInStep.clear();
  state.previewBeat = state.currentItem.steps[state.stepIdx]?.beatStart || 0;
  state.lastPlayedBeatFloor = Math.floor(state.previewBeat) - 1;
  syncBgmAudioToCurrentBeat();
  updateHud();
  updateKeyboardClasses();
  syncExpectedToEngine();
}

function updateLoopButton() {
  el.btnLoop.classList.toggle('toggled', state.loopState > 0);
  if (state.loopState === 0) el.btnLoop.textContent = '⟲ A–B';
  else if (state.loopState === 1) el.btnLoop.textContent = '⟲ Đặt B';
  else el.btnLoop.textContent = '⟲ Tắt lặp';
}

function handleLoopClick() {
  if (!state.currentItem?.steps?.length) return;
  if (state.loopState === 0) {
    state.loopState = 1;
    state.loopRange = { startStep: state.stepIdx, endStep: state.stepIdx };
    showToast('Đã đặt điểm A — đi tới cuối đoạn rồi bấm lại để đặt B');
  } else if (state.loopState === 1) {
    const start = Math.min(state.loopRange.startStep, state.stepIdx);
    const end = Math.max(state.loopRange.startStep, state.stepIdx);
    state.loopRange = { startStep: start, endStep: end };
    state.loopState = 2;
    state.stepIdx = start;
    showToast(`Đang lặp bước ${start + 1} → ${end + 1}`);
  } else {
    state.loopState = 0;
    state.loopRange = null;
    showToast('Đã tắt lặp đoạn A–B');
  }
  updateLoopButton();
}

// ---------------------------------------------------------------------------
// Note Event Handling (Mic + MIDI + Virtual Keys + Computer Keyboard)
// ---------------------------------------------------------------------------
function showSessionSummary() {
  const acc = state.attempts ? Math.round((state.hits / state.attempts) * 100) : 100;
  const elapsed = Math.max(1, Math.round((Date.now() - state.sessionStartTs) / 1000));
  recordBestScore(state.currentItem.id, acc);

  el.summaryTitle.textContent =
    state.currentItem.kind === 'level' && state.currentItem.stages?.length > 1
      ? `Hoàn thành Stage ${state.currentStageIdx + 1}/${state.currentItem.stages.length}!`
      : `Hoàn thành "${state.currentItem.title}"!`;
  el.sumAcc.textContent = `${acc}%`;
  el.sumCombo.textContent = String(state.maxCombo);
  el.sumWrong.textContent = String(state.wrongNotes);
  el.sumTime.textContent = `${elapsed}s`;

  const hasNextStage =
    state.currentItem.kind === 'level' &&
    state.currentStageIdx + 1 < (state.currentItem.stages?.length || 0);
  el.btnSumNext.hidden = !hasNextStage;
  el.summaryOverlay.hidden = false;
  state.synth.playCelebration(acc);
  renderLibraryList();
}

function handleNoteOn(midi, source = 'ui') {
  const step = getCurrentStep();
  let isWrong = false;

  if (step && el.chkWaitMode.checked && !state.isPreviewing) {
    state.attempts++;
    if (step.midis.includes(midi)) {
      if (!state.hitMidisInStep.has(midi)) {
        state.hitMidisInStep.add(midi);
        state.hits++;
      }
      const allDone = step.midis.every((m) => state.hitMidisInStep.has(m));
      if (allDone) {
        state.combo++;
        if (state.combo > state.maxCombo) state.maxCombo = state.combo;
        state.hitFlash = 1.0;
        playAccompanimentForCurrentStep();
        state.hitMidisInStep.clear();

        // Handle A-B loop wrap
        if (state.loopState === 2 && state.loopRange && state.stepIdx >= state.loopRange.endStep) {
          state.stepIdx = state.loopRange.startStep;
          showToast('⟲ Lặp lại đoạn A–B', 900);
        } else {
          state.stepIdx++;
        }

        syncExpectedToEngine();
        if (state.stepIdx >= state.currentItem.steps.length) {
          showSessionSummary();
        }
      }
    } else {
      isWrong = true;
      state.wrongNotes++;
      state.combo = 0;
    }
    updateHud();
  }

  state.activeKeys.set(midi, { source, isWrong, ts: performance.now() });
  updateDetectedReadout();
  updateKeyboardClasses();
}

function handleNoteOff(midi, source = 'ui') {
  const cur = state.activeKeys.get(midi);
  if (cur && cur.source === source) {
    state.activeKeys.delete(midi);
    updateDetectedReadout();
    updateKeyboardClasses();
  }
}

function updateDetectedReadout() {
  if (state.activeKeys.size === 0) {
    el.detectedNotes.textContent = '—';
    return;
  }
  const names = [...state.activeKeys.keys()]
    .sort((a, b) => a - b)
    .map((m) => midiToNoteName(m));
  el.detectedNotes.textContent = names.join(' ');
}

function updateHud() {
  if (!state.currentItem || !state.currentItem.steps.length) {
    el.hudStrip.hidden = true;
    return;
  }
  el.hudStrip.hidden = false;
  const step = getCurrentStep();
  el.hudTarget.textContent = step
    ? step.midis.map((m) => midiToNoteName(m)).join(' + ')
    : 'Xong!';
  el.hudProgress.textContent = `${Math.min(state.stepIdx, state.currentItem.steps.length)} / ${state.currentItem.steps.length}`;
  el.hudCombo.textContent = state.combo;
  const acc = state.attempts ? Math.round((state.hits / state.attempts) * 100) : 100;
  el.hudAccuracy.textContent = `${acc}%`;
  el.hudBpm.textContent = getEffectiveBpm();
}

function setTransportEnabled(enabled) {
  el.btnPlayPreview.disabled = !enabled;
  el.btnRestart.disabled = !enabled;
  el.btnPrevStep.disabled = !enabled;
  el.btnNextStep.disabled = !enabled;
  el.btnLoop.disabled = !enabled;
}

// ---------------------------------------------------------------------------
// Data Loading & Model Switching
// ---------------------------------------------------------------------------
async function loadNmfModel(filename) {
  const nmf = await fetch(`./public/data/${filename}`).then((r) => r.json());
  const wasRunning = state.micOn;
  if (wasRunning && state.audioEngine) {
    state.audioEngine.stop();
  }
  state.nmfModel = nmf;
  state.audioEngine = new PianoAudioEngine(nmf, state.engineConfig, {
    onNoteOn: (midi) => handleNoteOn(midi, 'mic'),
    onNoteOff: (midi) => handleNoteOff(midi, 'mic'),
    onFrame: (frame) => {
      state.rms = frame.rms;
      state.lastActivations.fill(0);
      const offset = frame.startMidi - START_MIDI;
      for (let i = 0; i < frame.activations.length; i++) {
        const idx = offset + i;
        if (idx >= 0 && idx < NUM_NOTES) state.lastActivations[idx] = frame.activations[i];
      }
    },
  });
  state.audioEngine.setSensitivity(parseFloat(el.sensSlider.value));
  syncExpectedToEngine();
  if (wasRunning) {
    await state.audioEngine.start();
  }
  showToast(`Đã chuyển mô hình: ${nmf.numNotes} nốt (MIDI ${nmf.startMidi}–${nmf.startMidi + nmf.numNotes - 1})`);
}

async function loadInitialData() {
  try {
    const [nmf, cfg, courses, journeys, songsIdx, levelsIdx, bgmMap, midiMap, mutopiaList] = await Promise.all([
      fetch('./public/data/nmf_4_5_octave.json').then((r) => r.json()),
      fetch('./public/data/engine_config.json').then((r) => r.json()),
      fetch('./public/data/courses.json').then((r) => r.json()),
      fetch('./public/data/course_journeys.json').then((r) => r.json()),
      fetch('./public/data/songs_index.json').then((r) => r.json()),
      fetch('./public/data/levels_index.json').then((r) => r.json()),
      fetch('./public/data/bgm_map.json').then((r) => r.ok ? r.json() : {}).catch(() => ({})),
      fetch('./public/data/midi_map.json').then((r) => r.ok ? r.json() : {}).catch(() => ({})),
      fetch('./public/data/mutopia_midi_index.json').then((r) => r.ok ? r.json() : []).catch(() => []),
    ]);

    state.nmfModel = nmf;
    state.engineConfig = cfg;
    state.courses = courses;
    state.courseJourneys = journeys;
    state.songsIndex = songsIdx;
    state.levelsIndex = levelsIdx;
    state.bgmMap = bgmMap || {};
    state.midiMap = midiMap || {};
    state.mutopiaList = Array.isArray(mutopiaList) ? mutopiaList : [];
    const bgmCount = songsIdx.filter((s) => Boolean(state.bgmMap[s.id])).length;
    if (el.chipBgm) el.chipBgm.textContent = `♫ Có nhạc (${bgmCount})`;
    if (el.chipMutopia) el.chipMutopia.textContent = `🎼 Cổ điển (${state.mutopiaList.length})`;

    state.audioEngine = new PianoAudioEngine(nmf, cfg, {
      onNoteOn: (midi) => handleNoteOn(midi, 'mic'),
      onNoteOff: (midi) => handleNoteOff(midi, 'mic'),
      onFrame: (frame) => {
        state.rms = frame.rms;
        state.lastActivations.set(frame.activations);
      },
    });
    state.audioEngine.setSensitivity(parseFloat(el.sensSlider.value));

    renderLibraryList();
    showToast(`Sẵn sàng! ${songsIdx.length} bài hát • ${levelsIdx.length} level • ${courses.length} khóa học`);
  } catch (err) {
    console.error(err);
    el.libraryList.innerHTML = `<div class="empty-hint">Lỗi tải dữ liệu. Hãy chạy qua HTTP server (xem README).</div>`;
  }
}

async function ensureSongsPlayable() {
  if (!state.songsPlayable) {
    showToast('Đang tải nốt nhạc cho 1,925 bài hát...');
    state.songsPlayable = await fetch('./public/data/songs_playable.json').then((r) => r.json());
  }
  return state.songsPlayable;
}

async function selectMutopiaMidi(entry, niceTitle) {
  try {
    showToast(`Đang mở ${niceTitle}...`);
    const buf = await fetch(entry.file).then((r) => r.arrayBuffer());
    const parsed = parseMidiArrayBuffer(buf);
    if (!parsed.steps.length) {
      showToast('File MIDI không có nốt nhạc hợp lệ');
      return;
    }
    stopPreview();
    state.currentItem = {
      kind: 'song',
      id: entry.file,
      title: niceTitle,
      artist: entry.composer,
      bpm: parsed.bpm,
      timeSignature: parsed.timeSignature,
      instruction: `Classical MIDI • ${entry.composer}`,
      ...parsed,
    };
    state.allStepsRaw = parsed.steps;
    resetPracticeStats();
    applyHandFilterToCurrent();
    el.songTitle.textContent = niceTitle;
    el.songMeta.textContent = `${entry.composer} • ${parsed.steps.length} bước • ${parsed.timeSignature} • ${parsed.bpm} BPM • Mutopia PD`;
    el.stagePills.hidden = true;
    setTransportEnabled(true);
    if (el.btnDownloadMidi) el.btnDownloadMidi.disabled = true;
    updateFavButton();
    if (window.innerWidth <= 900) el.sidebar.classList.add('collapsed');
    renderLibraryList();
  } catch (err) {
    showToast('Lỗi mở file MIDI: ' + err.message, 4000);
  }
}

async function selectSong(songEntry) {
  const all = await ensureSongsPlayable();
  const full = all[songEntry.id];
  if (!full) {
    showToast('Không tìm thấy dữ liệu nốt cho bài này');
    return;
  }
  stopPreview();
  const parsed = buildPlayableSteps(full);
  state.currentItem = {
    kind: 'song',
    id: full.id,
    title: full.title,
    artist: full.artist,
    bpm: full.bpm || 95,
    timeSignature: full.timeSignature || '4/4',
    instruction: 'Chơi theo nốt hiển thị trên khuông nhạc',
    ...parsed,
  };
  state.allStepsRaw = parsed.steps;
  resetPracticeStats();
  applyHandFilterToCurrent();

  el.songTitle.textContent = full.title;
  const bgmEntry = state.bgmMap[full.id];
  if (state.customBgmAudio && state.customBgmIsAuto) {
    state.customBgmAudio.pause();
    state.customBgmAudio = null;
    state.customBgmName = '';
  }
  if (bgmEntry && (!state.customBgmAudio || state.customBgmIsAuto)) {
    const audio = new Audio(bgmEntry.url);
    audio.loop = true;
    audio.volume = 0.5;
    audio.playbackRate = state.tempoScale;
    state.customBgmAudio = audio;
    state.customBgmName = bgmEntry.sourceTitle;
    state.customBgmIsAuto = true;
    el.songMeta.textContent = `${full.artist || 'Simply Piano'} • ${state.currentItem.steps.length} bước • ${full.timeSignature || '4/4'} • ${Math.round(full.bpm || 95)} BPM • ♫ Có nhạc nền miễn phí`;
    showToast(`♫ Có sẵn nhạc nền miễn phí (${bgmEntry.license}) — bấm "🎵 Nhạc nền" để phát!`, 3200);
  } else {
    el.songMeta.textContent = `${full.artist || 'Simply Piano'} • ${state.currentItem.steps.length} bước • ${full.timeSignature || '4/4'} • ${Math.round(full.bpm || 95)} BPM`;
  }
  el.stagePills.hidden = true;
  setTransportEnabled(true);
  if (el.btnDownloadMidi) el.btnDownloadMidi.disabled = !state.midiMap[full.id];
  updateFavButton();
  if (state.metronomeOn) restartMetronomeTimer();
  if (state.bgmOn) restartBgmTimer();
  if (window.innerWidth <= 900) el.sidebar.classList.add('collapsed');
  renderLibraryList();
}

async function selectLevel(levelEntry) {
  const shardKey = levelEntry.shard || '_';
  if (!state.levelShards.has(shardKey)) {
    showToast(`Đang tải gói level "${shardKey}"...`);
    const data = await fetch(`./public/data/levels/${shardKey}.json`).then((r) => r.json());
    state.levelShards.set(shardKey, data);
  }
  const lv = state.levelShards.get(shardKey)[levelEntry.id];
  if (!lv || !lv.stages?.length) {
    showToast('Level không có giai đoạn chơi được');
    return;
  }

  stopPreview();
  state.currentItem = {
    kind: 'level',
    id: lv.id,
    title: lv.title,
    shard: shardKey,
    stages: lv.stages,
    bpm: 90,
    timeSignature: '4/4',
    steps: [],
    rightEvents: [],
    leftEvents: [],
    rightAll: [],
    leftAll: [],
    totalBeats: 0,
  };
  loadLevelStage(0);
  renderStagePills(lv.stages);
  updateFavButton();
  if (window.innerWidth <= 900) el.sidebar.classList.add('collapsed');
  renderLibraryList();
}

function loadLevelStage(idx) {
  const st = state.currentItem.stages[idx];
  if (!st) return;
  state.currentStageIdx = idx;
  const parsed = buildPlayableSteps(st);
  state.currentItem.bpm = st.bpm || 90;
  state.currentItem.timeSignature = st.timeSignature || '4/4';
  state.currentItem.instruction = st.instruction || 'Play the following notes';
  state.currentItem.rightEvents = parsed.rightEvents;
  state.currentItem.leftEvents = parsed.leftEvents;
  state.currentItem.rightAll = parsed.rightAll;
  state.currentItem.leftAll = parsed.leftAll;
  state.currentItem.totalBeats = parsed.totalBeats;
  state.allStepsRaw = parsed.steps;

  resetPracticeStats();
  applyHandFilterToCurrent();

  el.songTitle.textContent = state.currentItem.title;
  el.songMeta.textContent = `Stage ${idx + 1}/${state.currentItem.stages.length} • ${state.currentItem.instruction} • ${state.currentItem.steps.length} bước`;
  setTransportEnabled(true);
  if (state.metronomeOn) restartMetronomeTimer();
  if (state.bgmOn) restartBgmTimer();
}

function renderStagePills(stages) {
  el.stagePills.innerHTML = '';
  el.stagePills.hidden = stages.length <= 1;
  stages.forEach((_, idx) => {
    const b = document.createElement('button');
    b.className = `stage-pill ${idx === state.currentStageIdx ? 'active' : ''}`;
    b.textContent = `Stage ${idx + 1}`;
    b.addEventListener('click', () => {
      loadLevelStage(idx);
      renderStagePills(stages);
    });
    el.stagePills.appendChild(b);
  });
}

// ---------------------------------------------------------------------------
// Library Rendering
// ---------------------------------------------------------------------------
function renderLibraryList() {
  const q = state.query.trim().toLowerCase();
  el.filterRow.style.display = state.tab === 'songs' ? 'flex' : 'none';
  if (el.levelFilter) el.levelFilter.style.display = state.tab === 'songs' ? 'block' : 'none';
  el.libraryList.innerHTML = '';

  if (state.tab === 'favorites') {
    const favs = state.favorites.filter((f) => !q || `${f.title} ${f.sub}`.toLowerCase().includes(q));
    if (!favs.length) {
      el.libraryList.innerHTML = `<div class="empty-hint">Chưa có bài yêu thích nào. Bấm ☆ bên cạnh tên bài để lưu!</div>`;
      return;
    }
    for (const f of favs) {
      const div = document.createElement('div');
      div.className = `list-item ${state.currentItem?.id === f.id ? 'selected' : ''}`;
      const score = state.bestScores[f.id];
      div.innerHTML = `
        <div class="item-title">⭐ ${escapeHtml(f.title)}</div>
        <div class="item-sub">
          <span>${escapeHtml(f.sub)}</span>
          <span class="badge ${score ? 'score-badge' : ''}">${score ? `${score}%` : f.kind === 'song' ? 'Bài hát' : 'Level'}</span>
        </div>`;
      div.addEventListener('click', () => (f.kind === 'song' ? selectSong(f) : selectLevel(f)));
      el.libraryList.appendChild(div);
    }
    return;
  }

  if (state.tab === 'songs') {
    if (state.filter === 'mutopia') {
      const list = state.mutopiaList.filter((m) => {
        const fname = m.file.split('/').pop();
        return !q || `${m.composer} ${fname}`.toLowerCase().includes(q);
      });
      if (!list.length) {
        el.libraryList.innerHTML = `<div class="empty-hint">Không tìm thấy bản cổ điển phù hợp.</div>`;
        return;
      }
      for (const m of list) {
        const fname = m.file.split('/').pop();
        const niceTitle = fname
          .replace(new RegExp(`^${m.composer}_`, 'i'), '')
          .replace(/\.mid$/i, '')
          .replace(/[_-]+/g, ' ')
          .trim();
        const div = document.createElement('div');
        div.className = `list-item ${state.currentItem?.id === m.file ? 'selected' : ''}`;
        div.innerHTML = `
          <div class="item-title">🎼 ${escapeHtml(niceTitle)}</div>
          <div class="item-sub">
            <span>${escapeHtml(m.composer)}</span>
            <span class="badge">MIDI PD</span>
          </div>`;
        div.addEventListener('click', () => selectMutopiaMidi(m, niceTitle));
        el.libraryList.appendChild(div);
      }
      return;
    }

    const filtered = state.songsIndex
      .filter((s) => {
        if (state.levelFilter !== 'all' && String(s.level) !== String(state.levelFilter)) return false;
        if (state.filter === 'bgm' && !state.bgmMap[s.id]) return false;
        if (state.filter === 'both' && !(s.hasLeft && s.hasRight)) return false;
        if (state.filter === 'right' && !(s.hasRight && !s.hasLeft)) return false;
        if (state.filter === 'left' && !(s.hasLeft && !s.hasRight)) return false;
        if (q && !`${s.title} ${s.artist} ${s.track || ''} lv${s.level || ''}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .slice(0, 150);

    if (!filtered.length) {
      el.libraryList.innerHTML = `<div class="empty-hint">Không tìm thấy bài hát phù hợp.</div>`;
      return;
    }

    for (const s of filtered) {
      const div = document.createElement('div');
      div.className = `list-item ${state.currentItem?.id === s.id ? 'selected' : ''}`;
      const handLabel = s.hasLeft && s.hasRight ? '2 tay' : s.hasLeft ? 'Tay trái' : 'Tay phải';
      const score = state.bestScores[s.id];
      const hasBgm = Boolean(state.bgmMap[s.id]);
      div.innerHTML = `
        <div class="item-title">${isFavorite(s.id) ? '★ ' : ''}${hasBgm ? '♫ ' : ''}${escapeHtml(s.title)}</div>
        <div class="item-sub">
          <span>Lv ${s.level || '?'} • ${escapeHtml(s.track || s.artist || '')} • ${Math.round(s.bpm)} BPM</span>
          <span class="badge ${score ? 'score-badge' : ''}">${score ? `${score}%` : hasBgm ? 'Có nhạc' : handLabel}</span>
        </div>`;
      div.addEventListener('click', () => selectSong(s));
      el.libraryList.appendChild(div);
    }
    return;
  }

  if (state.tab === 'levels') {
    const filtered = state.levelsIndex
      .filter((lv) => !q || `${lv.title} ${lv.id}`.toLowerCase().includes(q))
      .slice(0, 120);

    if (!filtered.length) {
      el.libraryList.innerHTML = `<div class="empty-hint">Không tìm thấy level phù hợp.</div>`;
      return;
    }

    for (const lv of filtered) {
      const div = document.createElement('div');
      div.className = `list-item ${state.currentItem?.id === lv.id ? 'selected' : ''}`;
      const score = state.bestScores[lv.id];
      div.innerHTML = `
        <div class="item-title">${isFavorite(lv.id) ? '★ ' : ''}${escapeHtml(lv.title)}</div>
        <div class="item-sub">
          <span>${escapeHtml(lv.uiType || 'level')}</span>
          <span class="badge ${score ? 'score-badge' : ''}">${score ? `${score}%` : `${lv.stageCount} stage`}</span>
        </div>`;
      div.addEventListener('click', () => selectLevel(lv));
      el.libraryList.appendChild(div);
    }
    return;
  }

  if (state.tab === 'courses') {
    if (state.selectedCourse) {
      const c = state.selectedCourse;
      const back = document.createElement('button');
      back.className = 'back-btn';
      back.textContent = '← Quay lại danh sách khóa học';
      back.addEventListener('click', () => {
        state.selectedCourse = null;
        renderLibraryList();
      });
      el.libraryList.appendChild(back);

      const header = document.createElement('div');
      header.className = 'course-header-box';
      header.innerHTML = `
        <div class="course-header-title">${escapeHtml(c.display?.title || c.id)}</div>
        <div class="course-header-desc">${escapeHtml(c.display?.description || '')}</div>`;
      el.libraryList.appendChild(header);

      const nodes = state.courseJourneys[c.id] || [];
      if (!nodes.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-hint';
        empty.textContent = 'Khóa học này chưa có bài luyện nốt trong APK.';
        el.libraryList.appendChild(empty);
        return;
      }

      for (const node of nodes) {
        const groupTitle = document.createElement('div');
        groupTitle.className = 'lesson-group-title';
        groupTitle.textContent = node.title || 'Bài học';
        el.libraryList.appendChild(groupTitle);

        for (const item of node.items) {
          if (q && !`${item.title} ${node.title}`.toLowerCase().includes(q)) continue;
          const div = document.createElement('div');
          div.className = `list-item ${state.currentItem?.id === item.id ? 'selected' : ''}`;
          const score = state.bestScores[item.id];
          const badge = score ? `${score}%` : item.kind === 'song' ? 'Bài hát' : 'Level';
          div.innerHTML = `
            <div class="item-title">${isFavorite(item.id) ? '★ ' : ''}${escapeHtml(item.title)}</div>
            <div class="item-sub">
              <span>${escapeHtml(item.artist || (item.kind === 'level' ? 'Bài luyện tập' : 'Simply Piano'))}</span>
              <span class="badge ${score ? 'score-badge' : ''}">${badge}</span>
            </div>`;
          div.addEventListener('click', () => {
            if (item.kind === 'song') selectSong({ id: item.id });
            else selectLevel({ id: item.id, shard: item.shard });
          });
          el.libraryList.appendChild(div);
        }
      }
      return;
    }

    const filtered = state.courses.filter(
      (c) => !q || `${c.display?.title || ''} ${c.display?.description || ''}`.toLowerCase().includes(q)
    );
    if (!filtered.length) {
      el.libraryList.innerHTML = `<div class="empty-hint">Không tìm thấy khóa học phù hợp.</div>`;
      return;
    }
    for (const c of filtered) {
      const div = document.createElement('div');
      div.className = 'list-item';
      const countText = c.itemCount ? `${c.lessonCount} phần • ${c.itemCount} bài` : 'Xem';
      div.innerHTML = `
        <div class="item-title">${escapeHtml(c.display?.title || c.id)}</div>
        <div class="item-sub">
          <span>${escapeHtml((c.display?.description || '').slice(0, 44))}</span>
          <span class="badge">${countText}</span>
        </div>`;
      div.addEventListener('click', () => {
        state.selectedCourse = c;
        el.searchInput.value = '';
        state.query = '';
        renderLibraryList();
      });
      el.libraryList.appendChild(div);
    }
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

// ---------------------------------------------------------------------------
// Auto-Play Preview
// ---------------------------------------------------------------------------
function togglePreview() {
  if (!state.currentItem?.steps?.length) return;
  if (state.isPreviewing) {
    stopPreview();
    return;
  }
  state.isPreviewing = true;
  state.previewBeat = state.currentItem.steps[state.stepIdx]?.beatStart || 0;
  state.previewPlayedIdx = state.stepIdx - 1;
  state.lastPlayedBeatFloor = Math.floor(state.previewBeat) - 1;
  state.previewLastTs = performance.now();
  syncBgmAudioToCurrentBeat();
  if (state.bgmOn && state.customBgmAudio) {
    state.customBgmAudio.playbackRate = state.tempoScale;
    state.customBgmAudio.play().catch(() => {});
  }
  el.btnPlayPreview.textContent = '⏸ Dừng nghe';
}

function stopPreview() {
  state.isPreviewing = false;
  if (state.customBgmAudio) {
    state.customBgmAudio.pause();
  }
  el.btnPlayPreview.textContent = '▶ Nghe thử';
}

// ---------------------------------------------------------------------------
// Canvas Rendering Loop
// ---------------------------------------------------------------------------
function resizeCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.floor(rect.width * dpr));
  const h = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h, dpr };
}

function renderFrame(ts) {
  el.rmsBar.style.width = `${Math.min(100, Math.round(state.rms * 420))}%`;

  let focusBeat = 0;
  if (state.currentItem?.steps?.length) {
    if (state.isPreviewing) {
      const baseBpm = state.currentItem.bpm || 90;
      const beatsPerSec = getEffectiveBpm() / 60;
      const beatsPerBar = Math.max(1, Math.round(getBeatsPerBar(state.currentItem.timeSignature || '4/4')));

      if (state.bgmOn && state.customBgmAudio && !state.customBgmAudio.paused) {
        // Lock visual note scrolling directly to the real audio playback clock!
        const audioSec = Math.max(0, state.customBgmAudio.currentTime - state.bgmOffsetSec);
        state.previewBeat = audioSec * (baseBpm / 60);
      } else {
        const dt = (ts - state.previewLastTs) / 1000;
        state.previewBeat += dt * beatsPerSec;
      }
      state.previewLastTs = ts;
      focusBeat = state.previewBeat;

      // Frame-accurate beat groove synced to focusBeat (when using built-in BGM)
      const beatFloor = Math.floor(focusBeat);
      if (beatFloor > state.lastPlayedBeatFloor) {
        state.lastPlayedBeatFloor = beatFloor;
        if (state.bgmOn && !state.customBgmAudio) {
          state.synth.playDrumBeat(((beatFloor % beatsPerBar) + beatsPerBar) % beatsPerBar, beatsPerBar, 0.28);
        }
      }

      while (
        state.previewPlayedIdx + 1 < state.currentItem.steps.length &&
        state.currentItem.steps[state.previewPlayedIdx + 1].beatStart <= focusBeat
      ) {
        state.previewPlayedIdx++;
        const st = state.currentItem.steps[state.previewPlayedIdx];
        const durSec = Math.max(0.25, st.durationBeats / beatsPerSec);
        // Play melody notes; if using built-in BGM, add gentle bass pad too
        for (const m of st.midis) state.synth.playNote(m, durSec, 0.22);
        if (state.bgmOn && !state.customBgmAudio && st.midis.length) {
          const bassMidi = Math.min(...st.midis) - 12;
          if (bassMidi >= 33) state.synth.playPadChord([bassMidi], durSec * 1.4, 0.11);
        }
        state.stepIdx = state.previewPlayedIdx;
        updateHud();
        updateKeyboardClasses();
      }

      if (focusBeat > state.currentItem.totalBeats + 1) {
        stopPreview();
        state.stepIdx = 0;
        state.previewBeat = 0;
        syncBgmAudioToCurrentBeat();
        updateHud();
        updateKeyboardClasses();
      }
    } else {
      focusBeat = getCurrentStep()?.beatStart ?? state.currentItem.totalBeats;
    }
  }

  state.hitFlash = Math.max(0, state.hitFlash - 0.06);
  if (state.isPreviewing) state.displayBeat = focusBeat;
  else state.displayBeat += (focusBeat - state.displayBeat) * 0.18;

  const { w, h, dpr } = resizeCanvas(el.rollCanvas);
  const ctx = el.rollCanvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  if (state.viewMode === 'sheet') {
    const progressRatio = state.currentItem?.steps?.length
      ? state.stepIdx / state.currentItem.steps.length
      : 0;
    renderSheetMusic(ctx, w, h, dpr, state.currentItem, state.displayBeat, state.hitFlash, {
      showNoteNames: el.chkNoteNames.checked,
      practiceHand: state.practiceHand,
      loopRange: state.loopState === 2 ? state.loopRange : null,
      progressRatio,
      instructionText: state.currentItem?.instruction || '',
    });
  } else {
    for (let m = START_MIDI; m <= END_MIDI; m++) {
      const info = state.keyCenters.get(m);
      if (!info || info.isBlack) continue;
      const x = (info.x - info.w / 2) * w;
      ctx.strokeStyle = m % 12 === 0 ? 'rgba(56,189,248,0.16)' : 'rgba(255,255,255,0.04)';
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    const hitY = h - 18 * dpr;
    ctx.strokeStyle = 'rgba(56,189,248,0.45)';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, hitY);
    ctx.lineTo(w, hitY);
    ctx.stroke();

    if (state.currentItem?.steps?.length) {
      const beatsVisible = 8;
      const pxPerBeat = (hitY - 12 * dpr) / beatsVisible;

      const drawEvent = (ev, color, isCurrent, dimmed) => {
        const topBeat = ev.beatStart + ev.durationBeats;
        if (topBeat < focusBeat - 1 || ev.beatStart > focusBeat + beatsVisible + 1) return;
        const yBottom = hitY - (ev.beatStart - focusBeat) * pxPerBeat;
        const barH = Math.max(14 * dpr, ev.durationBeats * pxPerBeat - 3 * dpr);
        const yTop = yBottom - barH;
        ctx.save();
        if (dimmed) ctx.globalAlpha = 0.25;
        for (const midi of ev.midis) {
          const info = state.keyCenters.get(midi);
          if (!info) continue;
          const barW = Math.max(8 * dpr, info.w * w * 0.84);
          const x = info.x * w - barW / 2;
          ctx.fillStyle = isCurrent ? '#facc15' : color;
          ctx.beginPath();
          const r = Math.min(6 * dpr, barW / 2, barH / 2);
          ctx.roundRect(x, yTop, barW, barH, r);
          ctx.fill();
          if (barH >= 18 * dpr && el.chkNoteNames.checked) {
            ctx.fillStyle = '#0f172a';
            ctx.font = `bold ${Math.round(9 * dpr)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(midiToNoteName(midi), x + barW / 2, yBottom - 4 * dpr);
          }
        }
        ctx.restore();
      };

      const curBeat = getCurrentStep()?.beatStart ?? -999;
      for (const ev of state.currentItem.leftEvents) {
        drawEvent(ev, '#a78bfa', !state.isPreviewing && Math.abs(ev.beatStart - curBeat) < 0.05, state.practiceHand === 'right');
      }
      for (const ev of state.currentItem.rightEvents) {
        drawEvent(ev, '#38bdf8', !state.isPreviewing && Math.abs(ev.beatStart - curBeat) < 0.05, state.practiceHand === 'left');
      }
    } else {
      ctx.fillStyle = 'rgba(148,163,184,0.55)';
      ctx.font = `${Math.round(14 * dpr)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('Chọn một bài hát hoặc khóa học bên trái để tập, hoặc bật Micro để chơi tự do!', w / 2, h / 2);
    }
  }

  if (el.chkVisualizer.checked) {
    el.nmfStrip.style.display = 'block';
    const nv = resizeCanvas(el.nmfCanvas);
    const nctx = el.nmfCanvas.getContext('2d');
    nctx.clearRect(0, 0, nv.w, nv.h);

    const maxScale = 10.0;
    for (let i = 0; i < NUM_NOTES; i++) {
      const midi = START_MIDI + i;
      const info = state.keyCenters.get(midi);
      if (!info) continue;
      const val = state.lastActivations[i] || 0;
      const norm = Math.min(1, val / maxScale);
      const barH = norm * (nv.h - 4 * nv.dpr);
      const bw = Math.max(4 * nv.dpr, info.w * nv.w * 0.72);
      const x = info.x * nv.w - bw / 2;

      nctx.fillStyle = state.activeKeys.has(midi)
        ? '#22c55e'
        : norm > 0.3
        ? '#38bdf8'
        : 'rgba(148,163,184,0.35)';
      nctx.fillRect(x, nv.h - barH, bw, barH);
    }

    const expThreshY = nv.h - (2.0 / maxScale) * (nv.h - 4 * nv.dpr);
    nctx.strokeStyle = 'rgba(34,197,94,0.5)';
    nctx.setLineDash([4 * nv.dpr, 4 * nv.dpr]);
    nctx.beginPath();
    nctx.moveTo(0, expThreshY);
    nctx.lineTo(nv.w, expThreshY);
    nctx.stroke();
    nctx.setLineDash([]);
  } else {
    el.nmfStrip.style.display = 'none';
  }

  requestAnimationFrame(renderFrame);
}

// ---------------------------------------------------------------------------
// Wire UI Events
// ---------------------------------------------------------------------------
el.btnMic.addEventListener('click', async () => {
  if (!state.audioEngine) {
    showToast('Engine NMF chưa tải xong...');
    return;
  }
  if (state.micOn) {
    state.audioEngine.stop();
    state.micOn = false;
    state.rms = 0;
    state.lastActivations.fill(0);
    el.btnMic.classList.remove('active');
    el.micLabel.textContent = 'Bật Micro';
    showToast('Đã tắt Micro');
  } else {
    try {
      state.audioEngine.setSensitivity(parseFloat(el.sensSlider.value));
      await state.audioEngine.start();
      state.micOn = true;
      el.btnMic.classList.add('active');
      el.micLabel.textContent = 'Đang nghe...';
      showToast('Đã bật Micro (16kHz FFT + β-NMF)! Hãy đánh thử một nốt đàn');
    } catch (err) {
      console.error(err);
      showToast('Không thể mở Microphone: ' + err.message, 4000);
    }
  }
});

el.sensSlider.addEventListener('input', () => {
  const v = parseFloat(el.sensSlider.value);
  el.sensVal.textContent = `${v.toFixed(1)}x`;
  if (state.audioEngine) state.audioEngine.setSensitivity(v);
});

el.modelSelect.addEventListener('change', () => {
  loadNmfModel(el.modelSelect.value).catch((err) => showToast('Lỗi đổi mô hình: ' + err.message));
});

el.btnMidi.addEventListener('click', async () => {
  try {
    const res = await connectMidiInputs({
      onNoteOn: (m) => {
        state.synth.playNote(m, 0.8);
        handleNoteOn(m, 'midi');
      },
      onNoteOff: (m) => handleNoteOff(m, 'midi'),
      onDevicesChange: (list) => showToast(`MIDI: ${list.length ? list.join(', ') : 'Đã ngắt kết nối'}`),
    });
    if (!res.supported) {
      showToast('Trình duyệt không hỗ trợ Web MIDI API (hãy dùng Chrome/Edge)', 3500);
    } else if (res.inputs.length) {
      showToast(`Đã kết nối MIDI: ${res.inputs.join(', ')}`);
      el.btnMidi.textContent = `MIDI (${res.inputs.length})`;
    } else {
      showToast('Không tìm thấy đàn MIDI nào đang cắm');
    }
  } catch (err) {
    showToast('Lỗi MIDI: ' + err.message);
  }
});

el.btnSidebar.addEventListener('click', () => el.sidebar.classList.toggle('collapsed'));
if (el.btnMobileOpts) {
  el.btnMobileOpts.addEventListener('click', () => {
    document.body.classList.toggle('show-mobile-opts');
    el.btnMobileOpts.classList.toggle('toggled');
  });
}
if (el.btnCloseSidebar) {
  el.btnCloseSidebar.addEventListener('click', () => el.sidebar.classList.add('collapsed'));
}
el.btnFav.addEventListener('click', toggleFavoriteCurrent);
el.btnPrevStep.addEventListener('click', () => stepBy(-1));
el.btnNextStep.addEventListener('click', () => stepBy(1));
el.btnLoop.addEventListener('click', handleLoopClick);

el.btnBgm.addEventListener('click', () => {
  state.bgmOn = !state.bgmOn;
  el.btnBgm.classList.toggle('toggled', state.bgmOn);
  restartBgmTimer();
  if (state.customBgmAudio) {
    showToast(
      state.bgmOn
        ? `Đã bật nhạc nền khớp nhịp: ${state.customBgmName} (bấm ▶ Nghe thử để chạy đồng bộ)`
        : 'Đã tắt nhạc nền',
      3000
    );
  } else {
    showToast(state.bgmOn ? `Đã bật nhạc nền tự động khớp từng nốt (${getEffectiveBpm()} BPM)` : 'Đã tắt nhạc nền');
  }
});

el.btnBgmFile.addEventListener('click', () => el.bgmFileInput.click());
el.bgmFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  if (state.customBgmAudio) {
    state.customBgmAudio.pause();
    URL.revokeObjectURL(state.customBgmAudio.src);
  }
  const url = URL.createObjectURL(file);
  const audio = new Audio(url);
  audio.loop = true;
  audio.volume = 0.55;
  audio.playbackRate = state.tempoScale;
  state.customBgmAudio = audio;
  state.customBgmName = file.name;
  state.customBgmIsAuto = false;
  state.bgmOn = true;
  el.btnBgm.classList.add('toggled');
  restartBgmTimer();
  showToast(`Đã nạp nhạc nền: ${file.name}`);
});

if (el.btnMidiFile && el.midiFileInput) {
  el.btnMidiFile.addEventListener('click', () => el.midiFileInput.click());
  el.midiFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiArrayBuffer(buf);
      if (!parsed.steps.length) {
        showToast('File MIDI không có nốt nhạc hợp lệ');
        return;
      }
      stopPreview();
      state.currentItem = {
        kind: 'song',
        id: `local_midi_${file.name}`,
        title: file.name.replace(/\.(mid|midi|kar)$/i, ''),
        artist: 'File MIDI/KAR',
        bpm: parsed.bpm,
        timeSignature: parsed.timeSignature,
        instruction: parsed.lyrics.length ? 'Karaoke MIDI đã nạp!' : 'Chơi theo file MIDI đã nạp',
        ...parsed,
      };
      state.allStepsRaw = parsed.steps;
      resetPracticeStats();
      applyHandFilterToCurrent();
      el.songTitle.textContent = state.currentItem.title;
      el.songMeta.textContent = `MIDI/KAR • ${parsed.steps.length} bước • ${parsed.timeSignature} • ${parsed.bpm} BPM`;
      el.stagePills.hidden = true;
      setTransportEnabled(true);
      if (el.btnDownloadMidi) el.btnDownloadMidi.disabled = true;
      updateFavButton();
      showToast(`Đã mở file MIDI: ${file.name} (${parsed.steps.length} bước)`);
    } catch (err) {
      showToast('Lỗi đọc file MIDI: ' + err.message, 4000);
    }
  });
}

if (el.btnDownloadMidi) {
  el.btnDownloadMidi.addEventListener('click', () => {
    const id = state.currentItem?.id;
    const url = id ? state.midiMap[id] : null;
    if (!url) {
      showToast('Bài này chưa có file .mid');
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.currentItem.title || 'song').replace(/[^a-zA-Z0-9_-]+/g, '_')}.mid`;
    a.click();
  });
}

el.btnMetronome.addEventListener('click', () => {
  state.metronomeOn = !state.metronomeOn;
  el.btnMetronome.classList.toggle('toggled', state.metronomeOn);
  restartMetronomeTimer();
  showToast(state.metronomeOn ? `Bật đếm nhịp (${getEffectiveBpm()} BPM)` : 'Đã tắt đếm nhịp');
});

el.btnViewMode.addEventListener('click', () => {
  state.viewMode = state.viewMode === 'sheet' ? 'roll' : 'sheet';
  el.btnViewMode.textContent = state.viewMode === 'sheet' ? '🎼 Khuông nhạc' : '🎹 Nốt rơi';
});

el.btnPlayPreview.addEventListener('click', togglePreview);

el.btnRestart.addEventListener('click', () => {
  stopPreview();
  resetPracticeStats();
  updateHud();
  updateKeyboardClasses();
  syncExpectedToEngine();
});

el.tempoSlider.addEventListener('input', () => {
  state.tempoScale = parseFloat(el.tempoSlider.value);
  el.tempoVal.textContent = `${state.tempoScale.toFixed(2)}×`;
  updateHud();
  if (state.metronomeOn) restartMetronomeTimer();
  if (state.bgmOn) restartBgmTimer();
});

el.handSelect.addEventListener('change', () => {
  state.practiceHand = el.handSelect.value;
  applyHandFilterToCurrent();
});

el.chkKeyHints.addEventListener('change', updateKeyboardClasses);

function shiftOctave(delta) {
  state.octaveOffset = Math.max(-2, Math.min(2, state.octaveOffset + delta));
  el.octVal.textContent = `C${4 + state.octaveOffset}`;
}
el.btnOctDown.addEventListener('click', () => shiftOctave(-1));
el.btnOctUp.addEventListener('click', () => shiftOctave(1));

el.btnSumReplay.addEventListener('click', () => {
  stopPreview();
  resetPracticeStats();
  updateHud();
  updateKeyboardClasses();
  syncExpectedToEngine();
});
el.btnSumNext.addEventListener('click', () => {
  el.summaryOverlay.hidden = true;
  if (state.currentItem?.kind === 'level' && state.currentStageIdx + 1 < state.currentItem.stages.length) {
    loadLevelStage(state.currentStageIdx + 1);
    renderStagePills(state.currentItem.stages);
  }
});
el.btnSumClose.addEventListener('click', () => {
  el.summaryOverlay.hidden = true;
});

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    btn.classList.add('active');
    state.tab = btn.dataset.tab;
    renderLibraryList();
  });
});

document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    state.filter = btn.dataset.filter;
    renderLibraryList();
  });
});

el.searchInput.addEventListener('input', () => {
  state.query = el.searchInput.value;
  renderLibraryList();
});

if (el.levelFilter) {
  el.levelFilter.addEventListener('change', () => {
    state.levelFilter = el.levelFilter.value;
    renderLibraryList();
  });
}

// Computer keyboard shortcuts & piano playing
const heldCodes = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

  if (e.code === 'Space') {
    e.preventDefault();
    togglePreview();
    return;
  }
  if (e.code === 'ArrowLeft') {
    e.preventDefault();
    stepBy(-1);
    return;
  }
  if (e.code === 'ArrowRight') {
    e.preventDefault();
    stepBy(1);
    return;
  }
  if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) {
    if (state.currentItem) el.btnRestart.click();
    return;
  }
  if (e.code === 'BracketLeft') {
    shiftOctave(-1);
    return;
  }
  if (e.code === 'BracketRight') {
    shiftOctave(1);
    return;
  }

  const baseMidi = BASE_KEY_MAP[e.code];
  if (baseMidi !== undefined && !heldCodes.has(e.code)) {
    heldCodes.add(e.code);
    const midi = Math.max(START_MIDI, Math.min(END_MIDI, baseMidi + state.octaveOffset * 12));
    state.synth.playNote(midi, 0.9);
    handleNoteOn(midi, 'kbd');
  }
});
window.addEventListener('keyup', (e) => {
  const baseMidi = BASE_KEY_MAP[e.code];
  if (baseMidi !== undefined) {
    heldCodes.delete(e.code);
    const midi = Math.max(START_MIDI, Math.min(END_MIDI, baseMidi + state.octaveOffset * 12));
    handleNoteOff(midi, 'kbd');
  }
});

// Init
if (window.innerWidth <= 900) {
  el.sidebar.classList.add('collapsed');
}
buildKeyboard();
loadInitialData();
requestAnimationFrame(renderFrame);
