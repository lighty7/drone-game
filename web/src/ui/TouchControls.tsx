import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CAMERA_MODE_LABELS,
  FLIGHT_MODE_LABELS,
  type CameraMode,
  type FlightMode,
  type TouchControlsSetting,
} from '../sim/protocol';

export interface TouchAxes {
  yaw: number;
  throttle: number; // [-1, 1], up positive, 0 = hover
  roll: number;
  pitch: number; // up (forward) positive
}

interface TouchControlsProps {
  active: boolean;
  setting: TouchControlsSetting;
  mode: FlightMode;
  cameraMode: CameraMode;
  onAxes: (axes: TouchAxes | null) => void;
  onPause: () => void;
  onCameraCycle: () => void;
  onModeCycle: () => void;
  onReset: () => void;
}

function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(pointer: coarse)');
    const handler = () => setCoarse(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return coarse;
}

interface StickProps {
  side: 'left' | 'right';
  label: string;
  onChange: (x: number, y: number) => void; // x right+, y up+
}

const Stick: React.FC<StickProps> = ({ side, label, onChange }) => {
  const baseRef = useRef<HTMLDivElement>(null);
  const pointerId = useRef<number | null>(null);
  const [thumb, setThumb] = useState({ x: 0, y: 0 });

  const update = (e: React.PointerEvent) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const radius = rect.width / 2;
    const cx = rect.left + radius;
    const cy = rect.top + rect.height / 2;
    let dx = (e.clientX - cx) / radius;
    let dy = (e.clientY - cy) / radius;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    setThumb({ x: dx, y: dy });
    onChange(dx, -dy);
  };

  const release = (e: React.PointerEvent) => {
    if (pointerId.current !== e.pointerId) return;
    pointerId.current = null;
    setThumb({ x: 0, y: 0 });
    onChange(0, 0);
  };

  return (
    <div
      ref={baseRef}
      className={`touch-stick touch-stick-${side}`}
      aria-label={label}
      onPointerDown={(e) => {
        if (pointerId.current !== null) return;
        e.preventDefault();
        pointerId.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        update(e);
      }}
      onPointerMove={(e) => {
        if (pointerId.current === e.pointerId) {
          e.preventDefault();
          update(e);
        }
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="touch-stick-cross" />
      <div
        className="touch-stick-thumb"
        style={{
          transform: `translate(calc(-50% + ${thumb.x * 50}%), calc(-50% + ${thumb.y * 50}%))`,
        }}
      />
      <span className="touch-stick-label">{label}</span>
    </div>
  );
};

export const TouchControls: React.FC<TouchControlsProps> = ({
  active,
  setting,
  mode,
  cameraMode,
  onAxes,
  onPause,
  onCameraCycle,
  onModeCycle,
  onReset,
}) => {
  const coarse = useCoarsePointer();
  const enabled = setting === 'on' || (setting === 'auto' && coarse);
  const visible = active && enabled;

  const axes = useRef<TouchAxes>({ yaw: 0, throttle: 0, roll: 0, pitch: 0 });
  const onAxesRef = useRef(onAxes);
  onAxesRef.current = onAxes;

  const emit = useCallback(() => {
    const a = axes.current;
    const idle = a.yaw === 0 && a.throttle === 0 && a.roll === 0 && a.pitch === 0;
    onAxesRef.current(idle ? null : { ...a });
  }, []);

  // Zero sticks whenever the overlay goes away (pause, menus, phase change).
  useEffect(() => {
    if (!visible) {
      axes.current = { yaw: 0, throttle: 0, roll: 0, pitch: 0 };
      onAxesRef.current(null);
    }
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      className="touch-root"
      onContextMenu={(e) => e.preventDefault()}
      onTouchMove={(e) => e.preventDefault()}
    >
      <div className="touch-buttons">
        <button type="button" className="touch-btn" onClick={onPause}>
          PAUSE
        </button>
        <button type="button" className="touch-btn" onClick={onCameraCycle}>
          CAM {CAMERA_MODE_LABELS[cameraMode]}
        </button>
        <button type="button" className={`touch-btn mode-${mode}`} onClick={onModeCycle}>
          {FLIGHT_MODE_LABELS[mode]}
        </button>
        <button type="button" className="touch-btn" onClick={onReset}>
          RESET
        </button>
      </div>
      <Stick
        side="left"
        label="THR / YAW"
        onChange={(x, y) => {
          axes.current.yaw = x;
          axes.current.throttle = y;
          emit();
        }}
      />
      <Stick
        side="right"
        label="PITCH / ROLL"
        onChange={(x, y) => {
          axes.current.roll = x;
          axes.current.pitch = y;
          emit();
        }}
      />
    </div>
  );
};
