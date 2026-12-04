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
  gyroEnabled: boolean;
  gyroStatus: 'off' | 'pending' | 'live' | 'unavailable' | 'denied';
  onVisibleChange: (visible: boolean) => void;
  onGyroRecalibrate: () => void;
  onAxes: (axes: TouchAxes | null) => void;
  onPause: () => void;
  onCameraCycle: () => void;
  onModeCycle: () => void;
  onReset: () => void;
  combat?: boolean;
  onFire?: (held: boolean) => void;
  onMissile?: () => void;
  onFlare?: () => void;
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
  gyroEnabled,
  gyroStatus,
  onVisibleChange,
  onGyroRecalibrate,
  onAxes,
  onPause,
  onCameraCycle,
  onModeCycle,
  onReset,
  combat = false,
  onFire,
  onMissile,
  onFlare,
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

  const onFireRef = useRef(onFire);
  onFireRef.current = onFire;
  useEffect(() => {
    if (!visible || !combat) onFireRef.current?.(false);
  }, [visible, combat]);

  const onVisibleRef = useRef(onVisibleChange);
  onVisibleRef.current = onVisibleChange;
  useEffect(() => {
    onVisibleRef.current(visible);
    return () => onVisibleRef.current(false);
  }, [visible]);

  const gyroLive = gyroEnabled && gyroStatus === 'live';
  useEffect(() => {
    axes.current.roll = 0;
    axes.current.pitch = 0;
    emit();
  }, [gyroLive, emit]);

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
        {gyroEnabled && (
          <button
            type="button"
            className="touch-btn"
            onClick={onGyroRecalibrate}
            title="Hold the device in your neutral pose, then tap"
          >
            RECAL GYRO
          </button>
        )}
      </div>
      {combat && (
        <div className="touch-combat">
          <button
            type="button"
            className="touch-btn touch-btn-flare"
            onPointerDown={(e) => {
              e.preventDefault();
              onFlare?.();
            }}
          >
            FLARE
          </button>
          <button
            type="button"
            className="touch-btn touch-btn-missile"
            onPointerDown={(e) => {
              e.preventDefault();
              onMissile?.();
            }}
          >
            MSL
          </button>
          <button
            type="button"
            className="touch-btn touch-btn-fire"
            onPointerDown={(e) => {
              e.preventDefault();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              onFire?.(true);
            }}
            onPointerUp={() => onFire?.(false)}
            onPointerCancel={() => onFire?.(false)}
            onLostPointerCapture={() => onFire?.(false)}
            onContextMenu={(e) => e.preventDefault()}
          >
            FIRE
          </button>
        </div>
      )}
      <Stick
        side="left"
        label="THR / YAW"
        onChange={(x, y) => {
          axes.current.yaw = x;
          axes.current.throttle = y;
          emit();
        }}
      />
      {gyroLive ? (
        <div className="touch-stick touch-stick-right" aria-label="Gyro steering">
          <span className="touch-stick-label">GYRO PITCH / ROLL</span>
        </div>
      ) : (
        <Stick
          side="right"
          label={
            gyroEnabled && gyroStatus === 'pending'
              ? 'PITCH / ROLL (tap for GYRO)'
              : 'PITCH / ROLL'
          }
          onChange={(x, y) => {
            axes.current.roll = x;
            axes.current.pitch = y;
            emit();
          }}
        />
      )}
    </div>
  );
};
