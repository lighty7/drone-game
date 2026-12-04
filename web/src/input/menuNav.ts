import { useEffect, useRef, useState } from 'react';

interface VerticalMenuNavOptions {
  active: boolean;
  itemCount: number;
  onActivate: (index: number) => void;
  onHover?: () => void;
  onBack?: () => void;
  onUnlockAudio?: () => void;
}

/**
 * Keyboard (Arrow/WASD + Enter/Space) and Gamepad (D-pad/Left Stick + A/B) menu navigation hook.
 */
export function useVerticalMenuNav({
  active,
  itemCount,
  onActivate,
  onHover,
  onBack,
  onUnlockAudio,
}: VerticalMenuNavOptions): {
  selectedIndex: number;
  setSelectedIndex: (idx: number) => void;
} {
  const [selectedIndex, setSelectedIndexState] = useState(0);
  const selectedRef = useRef(0);
  const callbacksRef = useRef({ onActivate, onHover, onBack, onUnlockAudio });
  callbacksRef.current = { onActivate, onHover, onBack, onUnlockAudio };

  const setSelectedIndex = (idx: number) => {
    const clamped = itemCount > 0 ? ((idx % itemCount) + itemCount) % itemCount : 0;
    if (clamped !== selectedRef.current) {
      selectedRef.current = clamped;
      setSelectedIndexState(clamped);
    }
  };

  useEffect(() => {
    if (!active) return;
    selectedRef.current = 0;
    setSelectedIndexState(0);
  }, [active]);

  useEffect(() => {
    if (!active || itemCount <= 0) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      callbacksRef.current.onUnlockAudio?.();

      if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        e.preventDefault();
        const next = (selectedRef.current - 1 + itemCount) % itemCount;
        selectedRef.current = next;
        setSelectedIndexState(next);
        callbacksRef.current.onHover?.();
      } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        e.preventDefault();
        const next = (selectedRef.current + 1) % itemCount;
        selectedRef.current = next;
        setSelectedIndexState(next);
        callbacksRef.current.onHover?.();
      } else if (e.code === 'Enter' || e.code === 'Space') {
        if (e.repeat) return;
        e.preventDefault();
        callbacksRef.current.onActivate(selectedRef.current);
      } else if (e.code === 'Escape') {
        if (e.repeat) return;
        if (callbacksRef.current.onBack) {
          e.preventDefault();
          callbacksRef.current.onBack();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, itemCount]);

  useEffect(() => {
    if (!active || itemCount <= 0) return;
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;

    let rafId = 0;
    let prevUp = false;
    let prevDown = false;
    let prevA = false;
    let prevB = false;
    let prevStart = false;
    let lastRepeatMs = 0;
    let initialized = false;

    const poll = (nowMs: number) => {
      const pads = navigator.getGamepads();
      let pad: Gamepad | null = null;
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (p && p.connected) {
          pad = p;
          break;
        }
      }

      if (pad) {
        const axisY = pad.axes[1] ?? 0;
        const up = Boolean(pad.buttons[12]?.pressed) || axisY < -0.58;
        const down = Boolean(pad.buttons[13]?.pressed) || axisY > 0.58;
        const btnA = Boolean(pad.buttons[0]?.pressed);
        const btnB = Boolean(pad.buttons[1]?.pressed);
        const btnStart = Boolean(pad.buttons[9]?.pressed);

        if (!initialized) {
          // Ignore held buttons on initial menu mount so A/Start don't double-trigger
          prevUp = up;
          prevDown = down;
          prevA = btnA;
          prevB = btnB;
          prevStart = btnStart;
          initialized = true;
        } else {
          if (up && (!prevUp || nowMs - lastRepeatMs > 210)) {
            lastRepeatMs = nowMs;
            callbacksRef.current.onUnlockAudio?.();
            const next = (selectedRef.current - 1 + itemCount) % itemCount;
            selectedRef.current = next;
            setSelectedIndexState(next);
            callbacksRef.current.onHover?.();
          } else if (down && (!prevDown || nowMs - lastRepeatMs > 210)) {
            lastRepeatMs = nowMs;
            callbacksRef.current.onUnlockAudio?.();
            const next = (selectedRef.current + 1) % itemCount;
            selectedRef.current = next;
            setSelectedIndexState(next);
            callbacksRef.current.onHover?.();
          }

          if (btnA && !prevA) {
            callbacksRef.current.onUnlockAudio?.();
            callbacksRef.current.onActivate(selectedRef.current);
          } else if ((btnB && !prevB) || (btnStart && !prevStart)) {
            callbacksRef.current.onUnlockAudio?.();
            callbacksRef.current.onBack?.();
          }

          prevUp = up;
          prevDown = down;
          prevA = btnA;
          prevB = btnB;
          prevStart = btnStart;
        }
      }

      rafId = requestAnimationFrame(poll);
    };

    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, [active, itemCount]);

  return { selectedIndex, setSelectedIndex };
}
