/**
 * Zero-dependency Standard MIDI File (.mid / .kar) parser for browsers.
 * Extracts tempo, time signature, note events split into right (MIDI >= 60)
 * and left (MIDI < 60) hands, plus optional embedded karaoke lyrics.
 */

import { midiToNoteName } from './musicEngine.js';

export function parseMidiArrayBuffer(buffer) {
  const view = new DataView(buffer);
  let pos = 0;

  const readStr = (len) => {
    let s = '';
    for (let i = 0; i < len && pos < view.byteLength; i++) {
      s += String.fromCharCode(view.getUint8(pos++));
    }
    return s;
  };
  const readU16 = () => {
    const v = view.getUint16(pos, false);
    pos += 2;
    return v;
  };
  const readU32 = () => {
    const v = view.getUint32(pos, false);
    pos += 4;
    return v;
  };
  const readVLQ = () => {
    let val = 0;
    while (pos < view.byteLength) {
      const b = view.getUint8(pos++);
      val = (val << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return val;
  };

  if (readStr(4) !== 'MThd') {
    throw new Error('Không phải file MIDI (.mid/.kar) hợp lệ.');
  }
  const headerLen = readU32();
  const format = readU16();
  const numTracks = readU16();
  const division = readU16();
  if (headerLen > 6) pos += headerLen - 6;
  const ppq = division & 0x8000 ? 480 : division || 480;

  let bpm = 100;
  let timeSignature = '4/4';
  const notes = [];
  const lyrics = [];

  for (let t = 0; t < numTracks && pos + 8 <= view.byteLength; t++) {
    const chunkId = readStr(4);
    const chunkLen = readU32();
    const trackEnd = Math.min(view.byteLength, pos + chunkLen);
    if (chunkId !== 'MTrk') {
      pos = trackEnd;
      continue;
    }

    let absTick = 0;
    let runningStatus = 0;
    const openNotes = new Map(); // `${ch}_${note}` -> startTick

    while (pos < trackEnd) {
      absTick += readVLQ();
      if (pos >= trackEnd) break;
      let status = view.getUint8(pos);
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        // Meta event
        const metaType = view.getUint8(pos++);
        const metaLen = readVLQ();
        const metaEnd = Math.min(trackEnd, pos + metaLen);
        if (metaType === 0x51 && metaLen === 3) {
          const mpqn =
            (view.getUint8(pos) << 16) |
            (view.getUint8(pos + 1) << 8) |
            view.getUint8(pos + 2);
          if (mpqn > 0) bpm = Math.round(60_000_000 / mpqn);
        } else if (metaType === 0x58 && metaLen >= 2) {
          const num = view.getUint8(pos);
          const den = 1 << view.getUint8(pos + 1);
          timeSignature = `${num}/${den}`;
        } else if (metaType === 0x05 || metaType === 0x01) {
          let txt = '';
          for (let i = pos; i < metaEnd; i++) txt += String.fromCharCode(view.getUint8(i));
          const clean = txt.replace(/\r|\n/g, ' ').trim();
          if (clean && !clean.startsWith('@') && metaType === 0x05) {
            lyrics.push({ beatStart: absTick / ppq, text: clean });
          }
        }
        pos = metaEnd;
      } else if (status === 0xf0 || status === 0xf7) {
        const syxLen = readVLQ();
        pos = Math.min(trackEnd, pos + syxLen);
      } else {
        const cmd = status & 0xf0;
        const ch = status & 0x0f;
        const d1 = view.getUint8(pos++);
        const hasTwo = cmd !== 0xc0 && cmd !== 0xd0;
        const d2 = hasTwo ? view.getUint8(pos++) : 0;

        // Skip percussion channel 10 (index 9) for piano sheet notes
        if (ch === 9) continue;

        const key = `${ch}_${d1}`;
        if (cmd === 0x90 && d2 > 0) {
          openNotes.set(key, absTick);
        } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
          const startTick = openNotes.get(key);
          if (startTick !== undefined) {
            openNotes.delete(key);
            const durBeats = Math.max(0.25, (absTick - startTick) / ppq);
            notes.push({
              beatStart: startTick / ppq,
              durationBeats: durBeats,
              midi: d1,
              noteName: midiToNoteName(d1),
              hand: d1 >= 60 ? 'right' : 'left',
            });
          }
        }
      }
    }
    pos = trackEnd;
  }

  notes.sort((a, b) => a.beatStart - b.beatStart || a.midi - b.midi);

  // Group simultaneous attacks per hand & merged steps
  const groupTrack = (list, hand) => {
    const out = [];
    const EPS = 0.08;
    for (const n of list) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.beatStart - n.beatStart) < EPS) {
        if (!last.midis.includes(n.midi)) {
          last.midis.push(n.midi);
          last.noteNames.push(n.noteName);
        }
        last.durationBeats = Math.max(last.durationBeats, n.durationBeats);
      } else {
        out.push({
          beatStart: n.beatStart,
          durationBeats: n.durationBeats,
          midis: [n.midi],
          noteNames: [n.noteName],
          isRest: false,
          fingering: null,
          hand,
        });
      }
    }
    return out;
  };

  const rightAll = groupTrack(notes.filter((n) => n.hand === 'right'), 'right');
  const leftAll = groupTrack(notes.filter((n) => n.hand === 'left'), 'left');
  const combined = [...rightAll, ...leftAll].sort((a, b) => a.beatStart - b.beatStart);

  const steps = [];
  const EPS = 0.08;
  for (const ev of combined) {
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
    format,
    bpm: Math.max(40, Math.min(220, bpm)),
    timeSignature,
    rightAll,
    leftAll,
    rightEvents: rightAll,
    leftEvents: leftAll,
    steps,
    totalBeats,
    lyrics,
  };
}
