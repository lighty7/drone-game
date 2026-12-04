function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Unified WebAudio synthesizer for proximity pings, ambient menu drone/wind, and UI blips.
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientNodesStarted = false;
  private ambientStops: Array<() => void> = [];

  private muted = false;
  private masterVolume = 0.75;
  private effectsVolume = 0.85;
  private menuAmbientActive = false;
  private timerSec = 0;
  private lastHoverMs = 0;

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncGains();
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolumes(masterVolume: number, effectsVolume: number): void {
    this.masterVolume = clamp(masterVolume, 0, 1);
    this.effectsVolume = clamp(effectsVolume, 0, 1);
    this.syncGains();
  }

  setMenuAmbientActive(active: boolean): void {
    this.menuAmbientActive = active;
    if (active && this.ctx && this.ctx.state === 'running' && !this.ambientNodesStarted) {
      this.startAmbientNodes();
    }
    this.syncGains();
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.effectsGain = this.ctx.createGain();
        this.ambientGain = this.ctx.createGain();

        this.effectsGain.connect(this.masterGain);
        this.ambientGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this.ambientGain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
        this.syncGains();
      } catch {
        this.ctx = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx
        .resume()
        .then(() => {
          if (this.menuAmbientActive && !this.ambientNodesStarted) {
            this.startAmbientNodes();
          }
          this.syncGains();
        })
        .catch(() => {});
    } else if (this.menuAmbientActive && !this.ambientNodesStarted) {
      this.startAmbientNodes();
      this.syncGains();
    }
  }

  private syncGains(): void {
    if (!this.ctx || !this.masterGain || !this.effectsGain || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    const masterTarget = this.muted ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.04);
    this.effectsGain.gain.setTargetAtTime(this.effectsVolume, now, 0.03);
    const ambientTarget = !this.muted && this.menuAmbientActive ? 1.0 : 0.0;
    this.ambientGain.gain.setTargetAtTime(ambientTarget, now, 0.25);
  }

  private startAmbientNodes(): void {
    if (!this.ctx || !this.ambientGain || this.ambientNodesStarted) return;
    this.ambientNodesStarted = true;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    try {
      // 1. Soft quadcopter standby hum (warm lowpassed oscillators + slow LFO)
      const humFilter = ctx.createBiquadFilter();
      humFilter.type = 'lowpass';
      humFilter.frequency.setValueAtTime(220, now);
      humFilter.Q.setValueAtTime(1.1, now);

      const humGain = ctx.createGain();
      humGain.gain.setValueAtTime(0.032, now);

      const oscA = ctx.createOscillator();
      oscA.type = 'triangle';
      oscA.frequency.setValueAtTime(72, now);

      const oscB = ctx.createOscillator();
      oscB.type = 'sine';
      oscB.frequency.setValueAtTime(108.5, now);

      const humLfo = ctx.createOscillator();
      humLfo.type = 'sine';
      humLfo.frequency.setValueAtTime(0.22, now);
      const humLfoGain = ctx.createGain();
      humLfoGain.gain.setValueAtTime(0.008, now);
      humLfo.connect(humLfoGain);
      humLfoGain.connect(humGain.gain);

      oscA.connect(humFilter);
      oscB.connect(humFilter);
      humFilter.connect(humGain);
      humGain.connect(this.ambientGain);

      oscA.start(now);
      oscB.start(now);
      humLfo.start(now);

      // 2. Soft wind wash (filtered looping pink-ish noise + slow sweep)
      const sampleRate = ctx.sampleRate || 44100;
      const len = sampleRate * 3;
      const noiseBuf = ctx.createBuffer(1, len, sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = clamp((b0 + b1 + b2 + white * 0.06) * 0.85, -1, 1);
      }

      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.setValueAtTime(340, now);
      windFilter.Q.setValueAtTime(0.95, now);

      const windLfo = ctx.createOscillator();
      windLfo.type = 'sine';
      windLfo.frequency.setValueAtTime(0.09, now);
      const windLfoGain = ctx.createGain();
      windLfoGain.gain.setValueAtTime(110, now);
      windLfo.connect(windLfoGain);
      windLfoGain.connect(windFilter.frequency);

      const windGain = ctx.createGain();
      windGain.gain.setValueAtTime(0.055, now);

      noiseSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(this.ambientGain);

      noiseSrc.start(now);
      windLfo.start(now);

      this.ambientStops.push(() => {
        oscA.stop();
        oscB.stop();
        humLfo.stop();
        noiseSrc.stop();
        windLfo.stop();
      });
    } catch {
      this.ambientNodesStarted = false;
    }
  }

  playHoverBlip(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHoverMs < 45) return;
    this.lastHoverMs = nowMs;
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.effectsGain) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, t);
    osc.frequency.exponentialRampToValueAtTime(920, t + 0.025);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.032, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);

    osc.connect(g);
    g.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.036);
  }

  playClickBlip(): void {
    this.unlock();
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.effectsGain) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(860, t + 0.048);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.062);

    osc.connect(g);
    g.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  playBackBlip(): void {
    this.unlock();
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.effectsGain) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(460, t);
    osc.frequency.exponentialRampToValueAtTime(310, t + 0.05);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.062);

    osc.connect(g);
    g.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  playLockedBlip(): void {
    this.unlock();
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.effectsGain) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.setValueAtTime(160, t + 0.03);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.025, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);

    osc.connect(g);
    g.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.075);
  }

  reset(): void {
    this.timerSec = 0;
  }

  update(dt: number, active: boolean, distanceM: number): void {
    if (!active || this.muted) {
      this.timerSec = 0;
      return;
    }

    // Cadence rises from 1.9s far out down to 0.16s near pad
    const clampedDist = clamp(distanceM, 2, 550);
    const interval = clamp(0.16 + (clampedDist / 460) * 1.65, 0.16, 1.9);

    this.timerSec += dt;
    if (this.timerSec < interval) return;
    this.timerSec = 0;

    if (!this.ctx || this.ctx.state !== 'running' || !this.effectsGain) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    const nearFactor = 1 - clamp(clampedDist / 350, 0, 1);
    const freq = 620 + nearFactor * 540;
    const peakGain = distanceM <= 60 ? 0.08 : 0.045;

    osc.type = distanceM <= 60 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.08, now + 0.05);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(gain);
    gain.connect(this.effectsGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  dispose(): void {
    for (const stop of this.ambientStops) {
      try {
        stop();
      } catch {
        // Ignore
      }
    }
    this.ambientStops = [];
    this.ambientNodesStarted = false;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export { GameAudio as ProximityAudio };
