function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * WebAudio proximity ping synthesizer whose pulse rate and pitch rise as the drone nears the pad.
 */
export class ProximityAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private timerSec = 0;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
      } catch {
        this.ctx = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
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

    if (!this.ctx || this.ctx.state !== 'running') return;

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
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
