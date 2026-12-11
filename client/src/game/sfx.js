export class Sfx {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.lastStepAt = 0;
  }

  ensure() {
    if (!this.enabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone({
    freq = 440,
    endFreq = freq,
    duration = 0.08,
    type = 'square',
    volume = 0.03,
    attack = 0.005,
    release = 0.04,
    when = 0,
    detune = 0,
  }) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + duration);
    }
    if (detune) osc.detune.setValueAtTime(detune, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + release);
  }

  noise({ duration = 0.12, volume = 0.03, when = 0, highpass = 400, lowpass = 5000 }) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = highpass;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lowpass;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    source.connect(hp);
    hp.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    source.start(t0);
    source.stop(t0 + duration + 0.02);
  }

  step() {
    const now = performance.now();
    if (now - this.lastStepAt < 90) return;
    this.lastStepAt = now;
    this.tone({ freq: 180, endFreq: 120, duration: 0.035, type: 'triangle', volume: 0.015 });
  }

  bombPlace() {
    this.tone({ freq: 140, endFreq: 70, duration: 0.12, type: 'square', volume: 0.035 });
    this.tone({ freq: 220, endFreq: 110, duration: 0.08, type: 'triangle', volume: 0.02, when: 0.01 });
  }

  explosion() {
    this.noise({ duration: 0.28, volume: 0.08, highpass: 120, lowpass: 2200 });
    this.tone({ freq: 90, endFreq: 35, duration: 0.28, type: 'sawtooth', volume: 0.05 });
  }

  wallBreak() {
    this.noise({ duration: 0.12, volume: 0.05, highpass: 500, lowpass: 5000 });
    this.tone({ freq: 260, endFreq: 90, duration: 0.08, type: 'square', volume: 0.02 });
  }

  coin() {
    this.tone({ freq: 880, endFreq: 1320, duration: 0.07, type: 'square', volume: 0.025 });
    this.tone({ freq: 1320, endFreq: 1760, duration: 0.09, type: 'square', volume: 0.02, when: 0.05 });
  }

  gem() {
    this.tone({ freq: 660, endFreq: 990, duration: 0.07, type: 'triangle', volume: 0.025 });
    this.tone({ freq: 990, endFreq: 1480, duration: 0.1, type: 'triangle', volume: 0.022, when: 0.05 });
    this.tone({ freq: 1480, endFreq: 1980, duration: 0.12, type: 'sine', volume: 0.015, when: 0.1 });
  }

  powerup() {
    this.tone({ freq: 440, endFreq: 660, duration: 0.07, type: 'square', volume: 0.02 });
    this.tone({ freq: 660, endFreq: 990, duration: 0.08, type: 'square', volume: 0.02, when: 0.06 });
    this.tone({ freq: 990, endFreq: 1320, duration: 0.1, type: 'square', volume: 0.018, when: 0.12 });
  }

  hit() {
    this.noise({ duration: 0.1, volume: 0.05, highpass: 300, lowpass: 3500 });
    this.tone({ freq: 180, endFreq: 70, duration: 0.14, type: 'sawtooth', volume: 0.03 });
  }

  death() {
    this.noise({ duration: 0.18, volume: 0.05, highpass: 200, lowpass: 2500 });
    this.tone({ freq: 220, endFreq: 55, duration: 0.32, type: 'sawtooth', volume: 0.04 });
    this.tone({ freq: 110, endFreq: 40, duration: 0.35, type: 'triangle', volume: 0.03, when: 0.03 });
  }

  push() {
    this.tone({ freq: 120, endFreq: 90, duration: 0.06, type: 'triangle', volume: 0.02 });
  }
}
