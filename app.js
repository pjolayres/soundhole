import { TUNINGS, noteParts, midiToFreq, freqToMidi, Tuner, pluck } from './tuner.js';
import { Metronome, tempoName, MIN_BPM, MAX_BPM } from './metronome.js';

const $ = (s) => document.querySelector(s);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ---------- Remembered settings ---------- */
const saved = (() => { try { return JSON.parse(localStorage.getItem('soundhole') || '{}'); } catch { return {}; } })();
const get = (k, d) => (k in saved ? saved[k] : d);
const save = (k, v) => { saved[k] = v; try { localStorage.setItem('soundhole', JSON.stringify(saved)); } catch { /* private mode */ } };

/* ---------- Dial drawing ---------- */
const C = 160;
const SPAN = 66; // degrees either side of top for ±50 cents
const pt = (r, deg) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [(C + r * Math.cos(a)).toFixed(2), (C + r * Math.sin(a)).toFixed(2)];
};
const arc = (r, a0, a1) => {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
};
const rosette = (id) => `
  <defs><radialGradient id="${id}" cx="50%" cy="40%" r="62%"><stop offset="0" class="stop-a"/><stop offset="1" class="stop-b"/></radialGradient></defs>
  <circle cx="160" cy="160" r="146" class="purf"/>
  <circle cx="160" cy="160" r="142.5" class="purf fine"/>
  <circle cx="160" cy="160" r="119.5" class="purf fine"/>
  <circle cx="160" cy="160" r="116" class="purf"/>
  <circle cx="160" cy="160" r="106" fill="url(#${id})"/>
  <circle cx="160" cy="160" r="106" class="hole-edge"/>`;

function drawTunerDial() {
  let ticks = '';
  for (let c = -50; c <= 50; c += 5) {
    const deg = (c * SPAN) / 50;
    const cls = c === 0 ? 'zero' : c % 25 === 0 ? 'mid' : '';
    const [r0, r1] = c === 0 ? [118, 145] : c % 25 === 0 ? [121, 141] : [125, 137];
    const [x0, y0] = pt(r0, deg);
    const [x1, y1] = pt(r1, deg);
    ticks += `<line class="tick ${cls}" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`;
  }
  const [fx, fy] = pt(131, -77);
  const [sx, sy] = pt(131, 77);
  $('#tsvg').innerHTML = `${rosette('hg-t')}
    <path class="mosaic" d="${arc(131, 86, 274)}"/>
    <path class="zone" d="${arc(131, -6.6, 6.6)}"/>
    ${ticks}
    <text class="flatsharp" x="${fx}" y="${fy}">♭</text>
    <text class="flatsharp" x="${sx}" y="${sy}">♯</text>
    <g class="bead" id="bead"><circle cx="160" cy="29" r="8.5"/></g>`;
}

/* =====================================================================
   Tuner
   ===================================================================== */
const S = {
  tuning: TUNINGS.some((t) => t.id === get('tuning')) ? get('tuning') : 'standard',
  a4: clamp(Number(get('a4', 440)) || 440, 415, 466),
  mode: get('mode', 'listen') === 'ear' ? 'ear' : 'listen',
  locked: null,
};
drawTunerDial();
const tdial = $('#tdial');
const bead = $('#bead');
const nl = $('#nl'), na = $('#na'), no = $('#no');
const tstatus = $('#tstatus');
const freqEl = $('#freq');
const stringsEl = $('#strings');
const micBtn = $('#micBtn');
const thint = $('#thint');
const live = $('#live');
const modeBtns = [...document.querySelectorAll('#tmode button')];
const tuning = () => TUNINGS.find((t) => t.id === S.tuning);

$('#tuning').innerHTML = TUNINGS.map((t) => `<option value="${t.id}">${t.name}</option>`).join('');
$('#tuning').value = S.tuning;

function renderStrings() {
  const t = tuning();
  stringsEl.hidden = !t.notes;
  stringsEl.innerHTML = !t.notes ? '' : t.notes.map((m, i) => {
    const p = noteParts(m, t.flats);
    const accWord = p.acc === '♯' ? ' sharp' : p.acc === '♭' ? ' flat' : '';
    return `<button type="button" class="string" data-i="${i}" aria-pressed="false" aria-label="String ${6 - i}, ${p.letter}${accWord}${p.oct}">${p.letter}<small>${p.acc}</small></button>`;
  }).join('');
}

function markStrings(target, ok) {
  stringsEl.querySelectorAll('.string').forEach((b, i) => {
    b.classList.toggle('target', i === target);
    b.classList.toggle('ok', i === target && ok);
    b.setAttribute('aria-pressed', String(S.locked === i));
  });
}

function showNote(midi, flats) {
  const p = noteParts(midi, flats);
  nl.textContent = p.letter;
  na.textContent = p.acc;
  no.textContent = p.oct;
}
function clearNote() { nl.textContent = '–'; na.textContent = ''; no.textContent = ''; }

const hist = [];
let lastHeard = 0, lastTarget = null, shown = 0, inTune = false, lastLive = '', lastLiveAt = 0;

function setIdle(msg) {
  tdial.dataset.state = 'idle';
  tstatus.textContent = msg;
  freqEl.textContent = ' ';
  hist.length = 0;
  lastTarget = null;
  inTune = false;
  markStrings(-1, false);
}

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
}

function onFrame(r) {
  const now = performance.now();
  if (r && r.freq >= 60 && r.freq <= 1100) {
    const m = freqToMidi(r.freq, S.a4);
    // A jump of more than half a semitone means a new note: start the average again.
    if (hist.length && Math.abs(m - median(hist)) > 0.5) hist.length = 0;
    hist.push(m);
    if (hist.length > 5) hist.shift();
    lastHeard = now;
    if (hist.length >= 3) render(median(hist));
  } else if (lastHeard && now - lastHeard > 1200) {
    lastHeard = 0;
    setIdle('Play a string');
  }
}

function render(mf) {
  const t = tuning();
  let idx = -1, target;
  if (!t.notes) {
    target = Math.round(mf);
  } else if (S.locked != null) {
    idx = S.locked;
    target = t.notes[idx];
  } else {
    idx = 0;
    t.notes.forEach((n, i) => { if (Math.abs(mf - n) < Math.abs(mf - t.notes[idx])) idx = i; });
    target = t.notes[idx];
  }
  const cents = (mf - target) * 100;
  if (target !== lastTarget) { shown = cents; lastTarget = target; inTune = false; }
  else shown += (cents - shown) * 0.35;

  inTune = Math.abs(shown) <= (inTune ? 7 : 4); // a little hysteresis so it doesn't flicker
  tdial.dataset.state = inTune ? 'tune' : 'live';
  showNote(target, t.flats);
  bead.setAttribute('transform', `rotate(${((clamp(shown, -50, 50) * SPAN) / 50).toFixed(2)} 160 160)`);

  const n = Math.round(Math.abs(shown));
  tstatus.textContent = inTune ? 'In tune'
    : Math.abs(shown) > 50 ? (shown < 0 ? 'Too low, tune up' : 'Too high, tune down')
    : `${n} ${n === 1 ? 'cent' : 'cents'} ${shown < 0 ? 'flat' : 'sharp'}`;
  freqEl.textContent = `${midiToFreq(mf, S.a4).toFixed(1)} Hz`;
  markStrings(idx, inTune);

  const p = noteParts(target, t.flats);
  announce(`${p.letter}${p.acc} ${inTune ? 'in tune' : shown < 0 ? 'flat' : 'sharp'}`);
}

function announce(text) {
  const now = performance.now();
  if (text !== lastLive && now - lastLiveAt > 1500) {
    live.textContent = text;
    lastLive = text;
    lastLiveAt = now;
  }
}

const MIC_ERRORS = {
  denied: 'Microphone access is blocked. Allow it for this site in your browser settings, then try again.',
  nomic: 'No microphone found. Connect one, or tune by ear instead.',
  insecure: 'The tuner needs a secure (https) address to use the microphone.',
  unsupported: "This browser can't use the microphone. Try tuning by ear instead.",
  failed: "The microphone didn't start. Close other apps that might be using it and try again.",
};

function updateHint() {
  const t = tuning();
  if (S.mode === 'ear') {
    thint.textContent = t.notes ? 'Tap a string to hear its note, then match it.' : 'Pick a guitar tuning to hear reference notes.';
  } else if (!tuner.running) {
    thint.textContent = 'Hold your phone near the soundhole.';
  } else if (!t.notes) {
    thint.textContent = 'Shows the nearest note to what you play.';
  } else if (S.locked != null) {
    thint.textContent = `Tuning string ${6 - S.locked} only. Tap it again to tune any string.`;
  } else {
    thint.textContent = 'Tap a string to tune only that one.';
  }
}

const tuner = new Tuner(onFrame);

async function startListening() {
  micBtn.disabled = true;
  try {
    await tuner.start();
    micBtn.textContent = 'Stop listening';
    micBtn.classList.add('on');
    clearNote();
    setIdle('Play a string');
    updateHint();
  } catch (e) {
    thint.textContent = MIC_ERRORS[e.code] || MIC_ERRORS.failed;
  } finally {
    micBtn.disabled = false;
    syncWake();
  }
}

function stopListening() {
  tuner.stop();
  micBtn.textContent = 'Start listening';
  micBtn.classList.remove('on');
  clearNote();
  setIdle('Tuner is off');
  updateHint();
  syncWake();
}

micBtn.addEventListener('click', () => (tuner.running ? stopListening() : startListening()));

function setMode(mode) {
  S.mode = mode;
  save('mode', mode);
  modeBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  S.locked = null;
  if (mode === 'ear') {
    if (tuner.running) stopListening();
    micBtn.hidden = true;
    clearNote();
    setIdle('Tap a string');
  } else {
    micBtn.hidden = false;
    clearNote();
    setIdle('Tuner is off');
  }
  updateHint();
}
modeBtns.forEach((b) => b.addEventListener('click', () => { if (S.mode !== b.dataset.mode) setMode(b.dataset.mode); }));

let earTimer = 0;
async function playString(i) {
  const t = tuning();
  const m = t.notes[i];
  const f = midiToFreq(m, S.a4);
  showNote(m, t.flats);
  tdial.dataset.state = 'ear';
  tstatus.textContent = `String ${6 - i}`;
  freqEl.textContent = `${f.toFixed(1)} Hz`;
  markStrings(i, false);
  clearTimeout(earTimer);
  const ms = await pluck(f);
  earTimer = setTimeout(() => { setIdle('Tap a string'); }, ms);
}

stringsEl.addEventListener('click', (e) => {
  const b = e.target.closest('.string');
  if (!b) return;
  const i = Number(b.dataset.i);
  if (S.mode === 'ear') { playString(i); return; }
  S.locked = S.locked === i ? null : i;
  lastTarget = null;
  markStrings(tdial.dataset.state === 'idle' ? -1 : i, false);
  updateHint();
});

$('#tuning').addEventListener('change', (e) => {
  S.tuning = e.target.value;
  save('tuning', S.tuning);
  S.locked = null;
  renderStrings();
  if (S.mode === 'ear') { clearNote(); setIdle('Tap a string'); }
  else setIdle(tuner.running ? 'Play a string' : 'Tuner is off');
  updateHint();
});

/* ---------- Settings dialog ---------- */
const dlg = $('#settings');
function setA4(v) {
  S.a4 = clamp(Math.round(v), 415, 466);
  save('a4', S.a4);
  $('#a4').textContent = `${S.a4} Hz`;
  $('#a4chip').textContent = S.a4;
  hist.length = 0;
}
$('#settingsBtn').addEventListener('click', () => (dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '')));

function hold(btn, fn) {
  let t1 = 0, t2 = 0;
  const stop = () => { clearTimeout(t1); clearInterval(t2); };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    stop();
    fn();
    t1 = setTimeout(() => { t2 = setInterval(fn, 70); }, 420);
  });
  ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((ev) => btn.addEventListener(ev, stop));
  btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}
hold($('#a4Down'), () => setA4(S.a4 - 1));
hold($('#a4Up'), () => setA4(S.a4 + 1));

/* ---------- Install ---------- */
let installEvt = null;
const installEls = [$('#installChip'), $('#installBtn')];
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvt = e;
  installEls.forEach((el) => { el.hidden = false; });
});
addEventListener('appinstalled', () => { installEvt = null; installEls.forEach((el) => { el.hidden = true; }); });
installEls.forEach((el) => el.addEventListener('click', async () => {
  if (!installEvt) return;
  installEvt.prompt();
  try { await installEvt.userChoice; } catch { /* ignore */ }
  installEvt = null;
  installEls.forEach((x) => { x.hidden = true; });
}));
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('#iosHint').hidden = !(isIOS && !standalone);

/* ---------- Offline ---------- */
const offlineEl = $('#offline');
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    offlineEl.textContent = "Offline mode couldn't be set up in this browser.";
  });
  navigator.serviceWorker.ready.then(() => { offlineEl.textContent = 'Saved on this device, so it works offline.'; });
} else {
  offlineEl.textContent = 'Offline mode needs the app to be opened from an https address.';
}

/* =====================================================================
   Metronome
   ===================================================================== */
const metro = new Metronome(onTick);
metro.bpm = clamp(Number(get('bpm', 100)) || 100, MIN_BPM, MAX_BPM);
metro.beats = clamp(Number(get('beats', 4)) || 4, 1, 12);
metro.sub = [1, 2, 3, 4].includes(get('sub')) ? get('sub') : 1;
metro.accent = get('accent', true) !== false;

const bpmEl = $('#bpm');
const tempoEl = $('#tempoName');
const range = $('#bpmRange');
const playBtn = $('#playBtn');
const tapBtn = $('#tap');
let segs = [];
let subDot = null;

function drawMetroDial() {
  const n = metro.beats;
  const gap = n > 1 ? 5 : 0;
  let beats = '';
  if (n === 1) {
    beats = `<circle class="beat first" cx="160" cy="160" r="131"/>`;
  } else {
    for (let i = 0; i < n; i++) {
      const a0 = (i * 360) / n - 180 / n + gap / 2;
      const a1 = ((i + 1) * 360) / n - 180 / n - gap / 2;
      beats += `<path class="beat${i === 0 && metro.accent ? ' first' : ''}" d="${arc(131, a0, a1)}"/>`;
    }
  }
  const [dx, dy] = pt(84, 0);
  $('#msvg').innerHTML = `${rosette('hg-m')}<g>${beats}</g><circle class="sub-dot" cx="${dx}" cy="${dy}" r="3.5"/>`;
  segs = [...document.querySelectorAll('#msvg .beat')];
  subDot = $('#msvg .sub-dot');
}

function onTick(beat, sub) {
  if (sub === 0) {
    segs.forEach((s, i) => s.classList.toggle('on', i === beat));
  } else {
    subDot.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => subDot.classList.remove('on')));
  }
}

function setBpm(v) {
  const b = clamp(Math.round(v), MIN_BPM, MAX_BPM);
  metro.bpm = b;
  bpmEl.textContent = b;
  tempoEl.textContent = tempoName(b);
  range.value = b;
  range.setAttribute('aria-valuetext', `${b} beats per minute, ${tempoName(b)}`);
  save('bpm', b);
}
range.addEventListener('input', () => setBpm(Number(range.value)));
hold($('#slower'), () => setBpm(metro.bpm - 1));
hold($('#faster'), () => setBpm(metro.bpm + 1));

function setBeats(n) {
  metro.beats = clamp(n, 1, 12);
  $('#beats').textContent = metro.beats;
  save('beats', metro.beats);
  metro.resetBar();
  drawMetroDial();
}
hold($('#beatsDown'), () => setBeats(metro.beats - 1));
hold($('#beatsUp'), () => setBeats(metro.beats + 1));

// Note-value icons: quarter, two eighths, triplet, four sixteenths.
function noteIcon(n, beams, label) {
  const xs = n === 1 ? [11] : Array.from({ length: n }, (_, i) => 4.5 + (i * 19) / (n - 1));
  let s = '';
  for (const x of xs) {
    s += `<ellipse cx="${x}" cy="20.5" rx="3.3" ry="2.4" transform="rotate(-22 ${x} 20.5)" stroke="none"/>`;
    s += `<line x1="${x + 3}" y1="20" x2="${x + 3}" y2="5.5" stroke-width="1.3"/>`;
  }
  if (n > 1) {
    const x0 = xs[0] + 2.35, x1 = xs[xs.length - 1] + 3.65;
    for (let b = 0; b < beams; b++) s += `<rect x="${x0}" y="${4.8 + b * 3.6}" width="${x1 - x0}" height="2.3" stroke="none"/>`;
  }
  if (label) s += `<text x="${(xs[0] + xs[xs.length - 1]) / 2 + 3}" y="1.5" font-size="6.5" font-weight="700" text-anchor="middle" stroke="none" font-family="system-ui, sans-serif">${label}</text>`;
  return `<svg viewBox="0 -5 30 30" aria-hidden="true">${s}</svg>`;
}
const SUBS = [
  { n: 1, icon: noteIcon(1, 0), label: 'One click per beat' },
  { n: 2, icon: noteIcon(2, 1), label: 'Two clicks per beat, eighth notes' },
  { n: 3, icon: noteIcon(3, 1, '3'), label: 'Three clicks per beat, triplets' },
  { n: 4, icon: noteIcon(4, 2), label: 'Four clicks per beat, sixteenth notes' },
];
$('#subs').innerHTML = SUBS.map((s) => `<button type="button" data-n="${s.n}" aria-label="${s.label}" aria-pressed="false">${s.icon}</button>`).join('');
function setSub(n) {
  metro.sub = n;
  save('sub', n);
  metro.resetBar();
  document.querySelectorAll('#subs button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.n) === n)));
}
document.querySelectorAll('#subs button').forEach((b) => b.addEventListener('click', () => setSub(Number(b.dataset.n))));

const accentBtn = $('#accent');
function setAccent(on) {
  metro.accent = on;
  save('accent', on);
  accentBtn.setAttribute('aria-checked', String(on));
  drawMetroDial();
}
accentBtn.addEventListener('click', () => setAccent(!metro.accent));

async function togglePlay() {
  if (metro.running) {
    metro.stop();
    playBtn.textContent = 'Start';
    playBtn.classList.remove('on');
    segs.forEach((s) => s.classList.remove('on'));
  } else {
    await metro.start();
    playBtn.textContent = 'Stop';
    playBtn.classList.add('on');
  }
  syncWake();
}
playBtn.addEventListener('click', togglePlay);

let taps = [];
function tap() {
  const t = performance.now();
  if (taps.length && t - taps[taps.length - 1] > 2000) taps = [];
  taps.push(t);
  if (taps.length > 6) taps.shift();
  if (taps.length >= 2) setBpm((60000 * (taps.length - 1)) / (taps[taps.length - 1] - taps[0]));
  tapBtn.classList.add('flash');
  setTimeout(() => tapBtn.classList.remove('flash'), 90);
}
tapBtn.addEventListener('pointerdown', (e) => { if (e.button === 0) tap(); });
tapBtn.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); tap(); }
});

// Keyboard: space starts/stops, T taps, arrows nudge tempo (when no control has focus).
document.addEventListener('keydown', (e) => {
  if ($('#metronome').hidden || dlg.open) return;
  const free = e.target === document.body;
  if (e.key === ' ' && free) { e.preventDefault(); togglePlay(); }
  else if ((e.key === 't' || e.key === 'T') && !e.repeat && free) tap();
  else if (free && (e.key === 'ArrowUp' || e.key === 'ArrowRight')) setBpm(metro.bpm + 1);
  else if (free && (e.key === 'ArrowDown' || e.key === 'ArrowLeft')) setBpm(metro.bpm - 1);
});

/* =====================================================================
   Tabs, screen wake lock, start-up
   ===================================================================== */
const tabBtns = [...document.querySelectorAll('.tabs [role="tab"]')];
function showView(id) {
  tabBtns.forEach((b) => {
    const on = b.dataset.view === id;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    document.getElementById(b.dataset.view).hidden = !on;
  });
  save('view', id);
  if (id !== 'tuner' && tuner.running) stopListening();
}
tabBtns.forEach((b, i) => {
  b.addEventListener('click', () => showView(b.dataset.view));
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = tabBtns[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabBtns.length) % tabBtns.length];
    next.focus();
    showView(next.dataset.view);
  });
});

let wake = null;
async function syncWake() {
  const want = tuner.running || metro.running;
  try {
    if (want && !wake && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => { wake = null; });
    } else if (!want && wake) {
      await wake.release();
      wake = null;
    }
  } catch { wake = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (tuner.running) stopListening(); // release the microphone when the app is in the background
  } else {
    syncWake();
  }
});

renderStrings();
setA4(S.a4);
setMode(S.mode);
drawMetroDial();
setBpm(metro.bpm);
$('#beats').textContent = metro.beats;
setSub(metro.sub);
accentBtn.setAttribute('aria-checked', String(metro.accent));
showView(get('view', 'tuner') === 'metronome' ? 'metronome' : 'tuner');
