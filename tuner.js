import { resume, setSession } from './audio.js';

// Strings listed low to high as MIDI note numbers (E2 = 40).
export const TUNINGS = [
  { id: 'standard', name: 'Standard', notes: [40, 45, 50, 55, 59, 64] },
  { id: 'dropd', name: 'Drop D', notes: [38, 45, 50, 55, 59, 64] },
  { id: 'halfdown', name: 'Half step down', notes: [39, 44, 49, 54, 58, 63], flats: true },
  { id: 'wholedown', name: 'Whole step down', notes: [38, 43, 48, 53, 57, 62] },
  { id: 'dropc', name: 'Drop C', notes: [36, 43, 48, 53, 57, 62] },
  { id: 'dadgad', name: 'DADGAD', notes: [38, 45, 50, 55, 57, 62] },
  { id: 'openg', name: 'Open G', notes: [38, 43, 50, 55, 59, 62] },
  { id: 'opend', name: 'Open D', notes: [38, 45, 50, 54, 57, 62] },
  { id: 'opene', name: 'Open E', notes: [40, 47, 52, 56, 59, 64] },
  { id: 'chromatic', name: 'Chromatic', notes: null },
];

const SHARPS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

export function noteParts(midi, flats = false) {
  const m = Math.round(midi);
  const name = (flats ? FLATS : SHARPS)[((m % 12) + 12) % 12];
  return { letter: name[0], acc: name.slice(1), oct: Math.floor(m / 12) - 1 };
}
export const midiToFreq = (m, a4 = 440) => a4 * 2 ** ((m - 69) / 12);
export const freqToMidi = (f, a4 = 440) => 69 + 12 * Math.log2(f / a4);

const GATE = 0.004;     // RMS below this counts as silence
const MIN_F = 60;       // a little under Drop C's low C (65.4 Hz)
const MAX_F = 1100;     // well above the 12th fret of the high E

/**
 * YIN pitch detection (de Cheveigné & Kawahara, 2002).
 * Returns { freq, clarity, rms } or null when there is no clear pitch.
 */
export function detectPitch(buf, sr, d) {
  const n = buf.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / n);
  if (rms < GATE) return null;

  const W = n >> 1;
  const tauMin = Math.max(2, Math.floor(sr / MAX_F));
  const tauMax = Math.min(W - 2, Math.ceil(sr / MIN_F));

  // Difference function, then cumulative mean normalised difference.
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let s = 0;
    for (let i = 0; i < W; i++) {
      const x = buf[i] - buf[i + tau];
      s += x * x;
    }
    running += s;
    d[tau] = running > 0 ? (s * tau) / running : 1;
  }

  // First dip under the threshold, followed down to its local minimum.
  const threshold = 0.15;
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    // No dip under threshold: accept the global minimum only if it is still fairly periodic.
    let best = tauMin;
    for (let t = tauMin + 1; t <= tauMax; t++) if (d[t] < d[best]) best = t;
    if (d[best] > 0.3) return null;
    tau = best;
  }

  // Parabolic interpolation for sub-sample accuracy.
  const a = d[tau - 1], b = d[tau], c = d[tau + 1];
  const den = a + c - 2 * b;
  const shift = den !== 0 ? (a - c) / (2 * den) : 0;
  const period = tau + Math.max(-1, Math.min(1, shift));
  return { freq: sr / period, clarity: 1 - b, rms };
}

/** Listens to the microphone and calls onFrame(result | null) once per animation frame. */
export class Tuner {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.running = false;
    this.loop = this.loop.bind(this);
  }

  async start() {
    if (this.running) return;
    if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { code: 'insecure' });
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
    const ctx = await resume();
    setSession('play-and-record');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      const code = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied'
        : e && e.name === 'NotFoundError' ? 'nomic' : 'failed';
      throw Object.assign(new Error(code), { code });
    }
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch { /* ignore */ } }

    this.ctx = ctx;
    this.stream = stream;
    this.src = ctx.createMediaStreamSource(stream);
    // Trim rumble and hiss outside the guitar's range.
    this.hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 50, Q: 0.7 });
    this.lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1500, Q: 0.7 });
    this.an = ctx.createAnalyser();
    this.an.fftSize = ctx.sampleRate > 50000 ? 4096 : 2048;
    // Some browsers only process nodes that reach the destination; route through silence.
    this.mute = new GainNode(ctx, { gain: 0 });
    this.src.connect(this.hp).connect(this.lp).connect(this.an).connect(this.mute).connect(ctx.destination);

    this.buf = new Float32Array(this.an.fftSize);
    this.d = new Float32Array((this.an.fftSize >> 1) + 2);
    this.skip = ctx.sampleRate > 50000; // halve the work at high sample rates
    this.frame = 0;
    this.running = true;
    this.raf = requestAnimationFrame(this.loop);
  }

  loop() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.skip && (this.frame++ & 1)) return;
    this.an.getFloatTimeDomainData(this.buf);
    this.onFrame(detectPitch(this.buf, this.ctx.sampleRate, this.d));
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.raf);
    try { this.src.disconnect(); this.mute.disconnect(); } catch { /* ignore */ }
    this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}

/** A short plucked-string tone at an exact pitch, for tuning by ear. */
let voice = null;
let wave = null;
export async function pluck(freq) {
  const ctx = await resume();
  setSession('playback');
  const now = ctx.currentTime;
  if (voice) {
    try {
      voice.g.gain.cancelScheduledValues(now);
      voice.g.gain.setTargetAtTime(0, now, 0.015);
      voice.o.stop(now + 0.08);
    } catch { /* ignore */ }
  }
  if (!wave) {
    const N = 24;
    const real = new Float32Array(N + 1);
    const imag = new Float32Array(N + 1);
    // Harmonics of a string plucked a fifth of the way along its length.
    for (let k = 1; k <= N; k++) imag[k] = Math.abs(Math.sin(k * Math.PI * 0.2)) / k ** 1.1;
    wave = ctx.createPeriodicWave(real, imag);
  }
  const t = now + 0.02;
  const o = new OscillatorNode(ctx, { frequency: freq });
  o.setPeriodicWave(wave);
  const lp = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0.5, frequency: Math.min(freq * 12, 12000) });
  lp.frequency.setValueAtTime(Math.min(freq * 12, 12000), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.6, 220), t + 2.4);
  const g = new GainNode(ctx, { gain: 0.0001 });
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.55, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.2, t + 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
  o.connect(lp).connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + 3.25);
  voice = { o, g };
  o.onended = () => { if (voice && voice.o === o) voice = null; };
  return 3200;
}
