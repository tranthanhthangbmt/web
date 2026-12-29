/**
 * Enhanced horizontal scrolling sheet music renderer (Simply Piano style).
 * Features:
 *   - White staff bar (treble, bass, or grand staff) with clef & time signature
 *   - Measure bar lines with measure numbers
 *   - Proper note heads, stems, flags, rests, ledger lines, accidentals, fingering
 *   - Optional note name labels (for sight-reading beginners)
 *   - Hand-practice dimming (focus on right or left hand)
 *   - A-B loop range highlight & subtle top-right progress bar
 *   - Glowing vertical playhead beam with green hit flash
 */

const LETTER_INDEX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

function parseNoteParts(noteName) {
  const m = String(noteName || '').trim().match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const accidental = m[2] || '';
  const octave = parseInt(m[3], 10);
  const diatonic = (octave + 1) * 7 + LETTER_INDEX[letter];
  return { letter, accidental, octave, diatonic, label: `${letter}${accidental === '#' ? '♯' : accidental === 'b' ? '♭' : ''}` };
}

export function getBeatsPerBar(timeSignature) {
  if (!timeSignature || typeof timeSignature !== 'string') return 4;
  const [num, den] = timeSignature.split('/').map((n) => parseInt(n, 10));
  if (!num || !den) return 4;
  return num * (4 / den);
}

function drawLedgerLines(ctx, x, diatonic, bottomDiatonic, bottomY, stepY, dpr, headRx) {
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = Math.max(1.5, 2 * dpr);
  const pad = headRx * 1.45;
  for (let d = bottomDiatonic - 2; d >= diatonic; d -= 2) {
    const ly = bottomY - (d - bottomDiatonic) * stepY;
    ctx.beginPath();
    ctx.moveTo(x - pad, ly);
    ctx.lineTo(x + pad, ly);
    ctx.stroke();
  }
  const topDiatonic = bottomDiatonic + 8;
  for (let d = topDiatonic + 2; d <= diatonic; d += 2) {
    const ly = bottomY - (d - bottomDiatonic) * stepY;
    ctx.beginPath();
    ctx.moveTo(x - pad, ly);
    ctx.lineTo(x + pad, ly);
    ctx.stroke();
  }
}

function drawStaffBackground(ctx, w, topY, lineGap, dpr, clefType, timeSig, dimmed) {
  const staffH = lineGap * 4;
  ctx.save();
  ctx.globalAlpha = dimmed ? 0.58 : 1;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, topY, w, staffH);

  // Outer thick borders
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = Math.max(1.5, 2 * dpr);
  ctx.beginPath();
  ctx.moveTo(0, topY);
  ctx.lineTo(w, topY);
  ctx.moveTo(0, topY + staffH);
  ctx.lineTo(w, topY + staffH);
  ctx.stroke();

  // Inner 3 lines
  ctx.lineWidth = Math.max(1, 1.3 * dpr);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
  for (let i = 1; i <= 3; i++) {
    const y = topY + i * lineGap;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Clef symbol on the left
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (clefType === 'bass') {
    ctx.font = `${Math.round(lineGap * 3.7)}px "Segoe UI Symbol", "Apple Symbols", serif`;
    ctx.fillText('𝄢', 38 * dpr, topY + lineGap * 1.9);
  } else {
    ctx.font = `${Math.round(lineGap * 5.2)}px "Segoe UI Symbol", "Apple Symbols", serif`;
    ctx.fillText('𝄞', 38 * dpr, topY + lineGap * 2.1);
  }

  // Time signature (e.g., 4/4)
  if (timeSig && typeof timeSig === 'string' && timeSig.includes('/')) {
    const [topNum, botNum] = timeSig.split('/');
    ctx.font = `bold ${Math.round(lineGap * 2.05)}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(topNum, 74 * dpr, topY + lineGap * 1.05);
    ctx.fillText(botNum, 74 * dpr, topY + lineGap * 3.0);
  }

  ctx.restore();
}

function drawNoteEvent(ctx, ev, x, bottomY, bottomDiatonic, lineGap, dpr, status, options) {
  const { showNoteNames, dimmed } = options;
  const stepY = lineGap / 2;
  const headRx = lineGap * 0.62;
  const headRy = lineGap * 0.44;
  const dur = ev.durationBeats || 1;

  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.28;

  if (ev.isRest) {
    ctx.fillStyle = '#0f172a';
    if (dur >= 3.5) {
      ctx.fillRect(x - headRx * 0.9, bottomY - lineGap * 3, headRx * 1.8, lineGap * 0.45);
    } else if (dur >= 1.75) {
      ctx.fillRect(x - headRx * 0.9, bottomY - lineGap * 2 - lineGap * 0.45, headRx * 1.8, lineGap * 0.45);
    } else if (dur >= 0.75) {
      ctx.font = `${Math.round(lineGap * 2.8)}px "Segoe UI Symbol", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('𝄽', x, bottomY - lineGap * 2);
    } else {
      ctx.font = `${Math.round(lineGap * 2.2)}px "Segoe UI Symbol", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('𝄾', x, bottomY - lineGap * 2);
    }
    ctx.restore();
    return;
  }

  const partsList = ev.noteNames.map(parseNoteParts).filter(Boolean);
  if (!partsList.length) {
    ctx.restore();
    return;
  }

  const isWhole = dur >= 3.5;
  const isHalf = dur >= 1.75 && dur < 3.5;
  const isHollow = isWhole || isHalf;
  const isEighth = dur < 0.75;
  const color = status === 'hit' ? '#16a34a' : '#0f172a';

  const avgOffset =
    partsList.reduce((acc, p) => acc + (p.diatonic - bottomDiatonic), 0) / partsList.length;
  const stemUp = avgOffset < 4;

  let minY = Infinity;
  let maxY = -Infinity;

  for (const p of partsList) {
    const ny = bottomY - (p.diatonic - bottomDiatonic) * stepY;
    if (ny < minY) minY = ny;
    if (ny > maxY) maxY = ny;

    drawLedgerLines(ctx, x, p.diatonic, bottomDiatonic, bottomY, stepY, dpr, headRx);

    if (p.accidental) {
      ctx.fillStyle = color;
      ctx.font = `bold ${Math.round(lineGap * 1.45)}px "Segoe UI Symbol", sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.accidental === '#' ? '♯' : '♭', x - headRx * 1.25, ny);
    }

    if (status === 'current' && !dimmed) {
      ctx.save();
      ctx.fillStyle = 'rgba(250, 204, 21, 0.65)';
      ctx.beginPath();
      ctx.ellipse(x, ny, headRx * 1.42, headRy * 1.54, -0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, ny);
    ctx.rotate(-0.22);
    ctx.beginPath();
    ctx.ellipse(0, 0, headRx, headRy, 0, 0, Math.PI * 2);
    if (isHollow) {
      ctx.fillStyle = status === 'hit' ? '#bbf7d0' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = Math.max(2, lineGap * 0.16);
      ctx.strokeStyle = color;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();
  }

  // Stem
  if (!isWhole) {
    const stemLen = lineGap * 3.05;
    const stemX = stemUp ? x + headRx * 0.88 : x - headRx * 0.88;
    const yStart = stemUp ? maxY : minY;
    const yEnd = stemUp ? minY - stemLen : maxY + stemLen;

    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.8, lineGap * 0.12);
    ctx.beginPath();
    ctx.moveTo(stemX, yStart);
    ctx.lineTo(stemX, yEnd);
    ctx.stroke();

    if (isEighth) {
      ctx.beginPath();
      if (stemUp) {
        ctx.moveTo(stemX, yEnd);
        ctx.quadraticCurveTo(stemX + lineGap * 0.9, yEnd + lineGap * 0.55, stemX + lineGap * 0.55, yEnd + lineGap * 1.55);
      } else {
        ctx.moveTo(stemX, yEnd);
        ctx.quadraticCurveTo(stemX + lineGap * 0.9, yEnd - lineGap * 0.55, stemX + lineGap * 0.55, yEnd - lineGap * 1.55);
      }
      ctx.stroke();
    }
  }

  // Fingering number above staff/note
  if (ev.fingering) {
    const cleanF = String(ev.fingering).replace(/[^1-5]/g, '');
    if (cleanF) {
      const label = cleanF.length > 1 ? cleanF.split('').join('·') : cleanF;
      const topOfStaff = bottomY - lineGap * 4;
      const fy = Math.min(topOfStaff - lineGap * 0.65, minY - lineGap * 1.15);
      ctx.fillStyle = status === 'current' ? '#fef08a' : 'rgba(255,255,255,0.92)';
      ctx.font = `bold ${Math.round(lineGap * 1.05)}px "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, x, fy);
    }
  }

  // Optional note name helper below note/staff (e.g. C4, D, E)
  if (showNoteNames) {
    const namesLabel = partsList.map((p) => p.label).join(' ');
    const ny = Math.max(bottomY + lineGap * 0.85, maxY + lineGap * 1.25);
    ctx.fillStyle = status === 'current' ? '#fef08a' : status === 'hit' ? '#86efac' : 'rgba(255,255,255,0.88)';
    ctx.font = `bold ${Math.max(10 * dpr, Math.round(lineGap * 0.78))}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(namesLabel, x, ny);
  }

  ctx.restore();
}

export function renderSheetMusic(ctx, w, h, dpr, item, focusBeat, hitFlash, opts = {}) {
  const {
    showNoteNames = true,
    practiceHand = 'both',
    loopRange = null,     // { startStep, endStep }
    progressRatio = 0,
    instructionText = '',
  } = opts;

  // Iconic purple Simply Piano stage background
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#7c3aed');
  grad.addColorStop(0.55, '#6d28d9');
  grad.addColorStop(1, '#5b21b6');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle top bar: instruction + progress pill inside stage (prevent overlap on narrow phones)
  const showInstr = Boolean(instructionText) && w >= 420 * dpr;
  if (showInstr) {
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = `600 ${Math.round(12 * dpr)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(instructionText.slice(0, 40), 14 * dpr, 10 * dpr);
  }

  if (item && item.steps && item.steps.length) {
    const pw = Math.min(180 * dpr, showInstr ? w * 0.25 : w * 0.42);
    const ph = 10 * dpr;
    const px = w - pw - 14 * dpr;
    const py = 10 * dpr;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, ph / 2);
    ctx.fill();
    if (progressRatio > 0) {
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.roundRect(px, py, Math.max(ph, pw * Math.min(1, progressRatio)), ph, ph / 2);
      ctx.fill();
    }
  }

  const hasRight = item && item.rightAll && item.rightAll.length > 0;
  const hasLeft = item && item.leftAll && item.leftAll.length > 0;
  const grandStaff = hasRight && hasLeft;

  const lineGap = grandStaff
    ? Math.max(9 * dpr, Math.min(17 * dpr, h / 17.5))
    : Math.max(13 * dpr, Math.min(23 * dpr, h / 11));

  const staffH = lineGap * 4;
  const trebleTopY = grandStaff ? h * 0.2 : (h - staffH) / 2;
  const bassTopY = grandStaff ? trebleTopY + staffH + lineGap * 2.9 : (h - staffH) / 2;

  const playheadX = Math.max(145 * dpr, w * 0.23);
  const pxPerBeat = Math.max(54 * dpr, Math.min(108 * dpr, w / 10.5));
  const timeSig = item?.timeSignature || '4/4';

  // Draw staff backgrounds
  if (grandStaff) {
    drawStaffBackground(ctx, w, trebleTopY, lineGap, dpr, 'treble', timeSig, practiceHand === 'left');
    drawStaffBackground(ctx, w, bassTopY, lineGap, dpr, 'bass', timeSig, practiceHand === 'right');
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.moveTo(4 * dpr, trebleTopY);
    ctx.lineTo(4 * dpr, bassTopY + staffH);
    ctx.stroke();
  } else if (hasLeft) {
    drawStaffBackground(ctx, w, bassTopY, lineGap, dpr, 'bass', timeSig, false);
  } else {
    drawStaffBackground(ctx, w, trebleTopY, lineGap, dpr, 'treble', timeSig, false);
  }

  // Optional A-B loop zone highlight
  if (loopRange && item?.steps?.length) {
    const ls = item.steps[loopRange.startStep];
    const le = item.steps[loopRange.endStep];
    if (ls && le) {
      const lx1 = playheadX + (ls.beatStart - focusBeat) * pxPerBeat - 18 * dpr;
      const lx2 = playheadX + (le.beatStart + le.durationBeats - focusBeat) * pxPerBeat + 18 * dpr;
      ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
      ctx.fillRect(lx1, 0, Math.max(10, lx2 - lx1), h);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
      ctx.lineWidth = 2 * dpr;
      ctx.setLineDash([5 * dpr, 5 * dpr]);
      ctx.beginPath();
      ctx.moveTo(lx1, 0); ctx.lineTo(lx1, h);
      ctx.moveTo(lx2, 0); ctx.lineTo(lx2, h);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Glowing vertical playhead beam
  const beamColor = hitFlash > 0 ? '74, 222, 128' : '255, 255, 255';
  const beamGrad = ctx.createLinearGradient(playheadX - 34 * dpr, 0, playheadX + 34 * dpr, 0);
  beamGrad.addColorStop(0, `rgba(${beamColor}, 0)`);
  beamGrad.addColorStop(0.5, `rgba(${beamColor}, ${hitFlash > 0 ? 0.58 : 0.44})`);
  beamGrad.addColorStop(1, `rgba(${beamColor}, 0)`);
  ctx.fillStyle = beamGrad;
  ctx.fillRect(playheadX - 34 * dpr, 0, 68 * dpr, h);

  if (!item) {
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = `600 ${Math.round(15 * dpr)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('Chọn một bài hát hoặc khóa học bên trái để xem khuông nhạc và luyện đàn!', w / 2, h * 0.85);
    return;
  }

  // Bar lines & measure numbers
  const beatsPerBar = getBeatsPerBar(timeSig);
  const startBarIdx = Math.max(0, Math.floor((focusBeat - 2) / beatsPerBar));
  const endBarBeat = focusBeat + (w - playheadX) / pxPerBeat + beatsPerBar;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = Math.max(1.2, 1.6 * dpr);
  for (let barIdx = startBarIdx; barIdx * beatsPerBar <= endBarBeat; barIdx++) {
    const b = barIdx * beatsPerBar;
    const bx = playheadX + (b - focusBeat) * pxPerBeat - pxPerBeat * 0.35;
    if (bx < 96 * dpr || bx > w) continue;
    const topBarY = grandStaff ? trebleTopY : (hasLeft ? bassTopY : trebleTopY);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = `600 ${Math.round(10 * dpr)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(barIdx + 1), bx + 3 * dpr, topBarY - 3 * dpr);

    if (grandStaff) {
      ctx.beginPath();
      ctx.moveTo(bx, trebleTopY);
      ctx.lineTo(bx, trebleTopY + staffH);
      ctx.moveTo(bx, bassTopY);
      ctx.lineTo(bx, bassTopY + staffH);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(bx, topBarY);
      ctx.lineTo(bx, topBarY + staffH);
      ctx.stroke();
    }
  }

  const EPS = 0.05;
  const drawTrack = (events, bottomY, bottomDiatonic, dimmed) => {
    if (!events) return;
    for (const ev of events) {
      const x = playheadX + (ev.beatStart - focusBeat) * pxPerBeat;
      if (x < 92 * dpr || x > w + 60 * dpr) continue;
      let status = 'upcoming';
      if (!ev.isRest) {
        if (ev.beatStart < focusBeat - EPS) status = 'hit';
        else if (Math.abs(ev.beatStart - focusBeat) < EPS) status = 'current';
      }
      drawNoteEvent(ctx, ev, x, bottomY, bottomDiatonic, lineGap, dpr, status, { showNoteNames, dimmed });
    }
  };

  if (hasRight) drawTrack(item.rightAll, trebleTopY + staffH, 37, grandStaff && practiceHand === 'left');
  if (hasLeft) drawTrack(item.leftAll, bassTopY + staffH, 25, grandStaff && practiceHand === 'right');

  ctx.strokeStyle = hitFlash > 0 ? 'rgba(74, 222, 128, 0.92)' : 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  ctx.moveTo(playheadX, 0);
  ctx.lineTo(playheadX, h);
  ctx.stroke();
}
