import { resume, setSession } from './audio.js';

export const MIN_BPM = 30;
export const MAX_BPM = 260;

const MARKINGS = [
  [45, 'Grave'], [60, 'Largo'], [66, 'Larghetto'], [76, 'Adagio'],
  [108, 'Andante'], [120, 'Moderato'], [168, 'Allegro'], [200, 'Presto'], [Infinity, 'Prestissimo'],
];
export const tempoName = (bpm) => MARKINGS.find(([max]) => bpm < max)[1];

// A worker keeps the scheduler ticking when the main thread is busy or throttled.
const WORKER_SRC = `let id=null;onmessage=e=>{if(e.data==='start'){clearInterval(id);id=setInterval(()=>postMessage(0),25)}else{clearInterval(id);id=null}}`;

/**
 * Look-ahead scheduler: clicks are queued on the audio clock a little ahead of time,
 * so timing stays sample-accurate even if the UI stutters.
 */
export class Metronome {
  constructor(onTick) {
    this.onTick = onTick;   // (beat, sub) when a click is heard
    this.bpm = 100;
    this.beats = 4;
    this.sub = 1;
    this.accent = true;
    this.running = false;
    this.queue = [];
    this.schedule = this.schedule.bind(this);
    this.draw = this.draw.bind(this);
  }

  async start() {
    if (this.running) return;
    const ctx = await resume();
    setSession('playback');
    this.ctx = ctx;
    if (!this.out) {
      this.out = new GainNode(ctx, { gain: 0.9 });
      this.out.connect(ctx.destination);
    }
    this.step = 0;
    this.next = ctx.currentTime + 0.08;
    this.queue.length = 0;
    this.running = true;
    try {
      if (!this.worker) {
        this.worker = new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })));
        this.worker.onmessage = this.schedule;
      }
      this.worker.postMessage('start');
    } catch {
      this.worker = null;
      this.timer = setInterval(this.schedule, 25);
    }
    this.schedule();
    this.raf = requestAnimationFrame(this.draw);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (this.worker) this.worker.postMessage('stop');
    clearInterval(this.timer);
    cancelAnimationFrame(this.raf);
    this.queue.length = 0;
  }

  /** Start the bar again from beat one at the next click (after changing the meter). */
  resetBar() { this.step = 0; }

  get stepsPerBar() { return this.beats * this.sub; }

  schedule() {
    if (!this.running) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    // After the app was suspended, skip missed clicks instead of firing them all at once.
    if (this.next < now - 0.05) this.next = now + 0.05;
    const ahead = document.hidden ? 1.5 : 0.12;
    while (this.next < now + ahead) {
      const s = this.step % this.stepsPerBar;
      const beat = Math.floor(s / this.sub);
      const sub = s % this.sub;
      this.click(this.next, beat, sub);
      this.queue.push({ t: this.next, beat, sub });
      this.next += 60 / this.bpm / this.sub;
      this.step = s + 1;
    }
  }

  click(t, beat, sub) {
    const ctx = this.ctx;
    let f, v;
    if (sub > 0) { f = 800; v = 0.3; }
    else if (beat === 0 && this.accent && this.beats > 1) { f = 1760; v = 1; }
    else { f = 1200; v = 0.7; }
    const o = new OscillatorNode(ctx, { type: 'sine', frequency: f });
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.8, t + 0.04);
    const g = new GainNode(ctx, { gain: 0.0001 });
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.06);
  }

  draw() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.draw);
    const lag = Math.min(this.ctx.outputLatency || 0, 0.3);
    const now = this.ctx.currentTime - lag;
    let last = null;
    while (this.queue.length && this.queue[0].t <= now) last = this.queue.shift();
    if (last) this.onTick(last.beat, last.sub);
  }
}
