// One shared AudioContext for the tuner, the reference tones and the metronome.
let ctx = null;

export function getCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
  }
  return ctx;
}

// Must be called from a user gesture the first time (browser autoplay rules).
export async function resume() {
  const c = getCtx();
  if (c.state !== 'running') {
    try { await c.resume(); } catch { /* ignore */ }
  }
  return c;
}

// iOS 17+: lets the metronome play with the silent switch on, and keeps the mic usable.
export function setSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* ignore */ }
}
