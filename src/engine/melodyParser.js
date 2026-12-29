import { noteNameToMidi } from './musicEngine.js';

/**
 * Parse Simply Piano's melody notation:
 *   "-:1 -:1/8 F4:1/8%4 E3A3:1%31 *CriticalSectionStart:*"
 *
 * Returns an array of events:
 *   { beatStart, durationBeats, midis: number[], noteNames: string[], isRest, fingering, hand }
 */
export function parseDuration(durStr) {
  if (!durStr) return 1; // 1 quarter beat fallback
  const s = durStr.trim();
  if (s.includes('/')) {
    const [num, den] = s.split('/');
    const wholeFrac = parseFloat(num) / parseFloat(den);
    return Number.isFinite(wholeFrac) ? wholeFrac * 4 : 1; // 1 whole note = 4 quarter beats
  }
  const val = parseFloat(s);
  return Number.isFinite(val) ? val * 4 : 1;
}

export function parseMelodyTrack(melodyStr, hand = 'right') {
  if (!melodyStr || typeof melodyStr !== 'string') return [];
  const tokens = melodyStr.trim().split(/\s+/);
  const events = [];
  let cursorBeats = 0;

  for (const raw of tokens) {
    if (!raw || raw.startsWith('*')) continue; // skip *CriticalSectionStart:* etc.

    // Split fingering (%...)
    const [mainPart, fingering] = raw.split('%');
    const [pitchPart, durPart] = mainPart.split(':');
    const durationBeats = parseDuration(durPart);

    if (!pitchPart || pitchPart === '-' || pitchPart.toLowerCase() === 'r') {
      events.push({
        beatStart: cursorBeats,
        durationBeats,
        midis: [],
        noteNames: [],
        isRest: true,
        fingering: null,
        hand,
      });
      cursorBeats += durationBeats;
      continue;
    }

    // Match all note names in a chord, e.g. "E3A3", "Bb4", "F#3C4"
    const noteMatches = pitchPart.match(/[A-Ga-g][#b]?-?\d/g);
    if (!noteMatches || noteMatches.length === 0) {
      cursorBeats += durationBeats;
      continue;
    }

    const midis = [];
    const noteNames = [];
    for (const nm of noteMatches) {
      const m = noteNameToMidi(nm);
      if (m !== null) {
        midis.push(m);
        noteNames.push(nm);
      }
    }

    events.push({
      beatStart: cursorBeats,
      durationBeats,
      midis,
      noteNames,
      isRest: midis.length === 0,
      fingering: fingering || null,
      hand,
    });
    cursorBeats += durationBeats;
  }

  return events;
}

/**
 * Merge left and right hands into sorted playable steps (grouping simultaneous note attacks).
 */
export function buildPlayableSteps(songOrStage) {
  const rightAll = parseMelodyTrack(songOrStage.right, 'right');
  const leftAll = parseMelodyTrack(songOrStage.left, 'left');
  const rightEvents = rightAll.filter((e) => !e.isRest);
  const leftEvents = leftAll.filter((e) => !e.isRest);
  const all = [...rightEvents, ...leftEvents].sort((a, b) => a.beatStart - b.beatStart);

  const steps = [];
  const EPS = 0.05;
  for (const ev of all) {
    const last = steps[steps.length - 1];
    if (last && Math.abs(last.beatStart - ev.beatStart) < EPS) {
      for (let i = 0; i < ev.midis.length; i++) {
        if (!last.midis.includes(ev.midis[i])) {
          last.midis.push(ev.midis[i]);
          last.noteNames.push(ev.noteNames[i]);
          last.hands.push(ev.hand);
        }
      }
      last.durationBeats = Math.max(last.durationBeats, ev.durationBeats);
    } else {
      steps.push({
        beatStart: ev.beatStart,
        durationBeats: ev.durationBeats,
        midis: [...ev.midis],
        noteNames: [...ev.noteNames],
        hands: ev.midis.map(() => ev.hand),
      });
    }
  }

  const totalBeats = steps.length
    ? Math.max(...steps.map((s) => s.beatStart + s.durationBeats))
    : 0;

  return {
    steps,
    rightEvents,
    leftEvents,
    rightAll,
    leftAll,
    totalBeats,
  };
}
