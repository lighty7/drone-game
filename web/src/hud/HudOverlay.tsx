import React from 'react';
import {
  CAMERA_MODE_LABELS,
  FLIGHT_MODE_LABELS,
  type CameraMode,
  type FlightMode,
  type SimBackend,
  type TargetZone,
} from '../sim/protocol';
import { AttitudeHorizon } from './AttitudeHorizon';
import { CompassStrip } from './CompassStrip';
import { Minimap } from './Minimap';

export interface TelemetryView {
  x: number;
  y: number;
  z: number;
  agl: number;
  speedMs: number;
  vSpeedMs: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  batteryPct: number;
  batteryWh: number;
  powerW: number;
  damagePct: number;
  crashed: boolean;
  grounded: boolean;
  nearestObstacleM: number;
  throttle: number;
}

interface HudOverlayProps {
  telemetry: TelemetryView;
  mode: FlightMode;
  cameraMode: CameraMode;
  backend: SimBackend;
  inputSource: 'keyboard' | 'gamepad';
  terrainJson: string;
  obstaclesJson: string;
  worldVersion: number;
  targetZone: TargetZone | null;
  onOpenSettings: () => void;
  onReset: () => void;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  telemetry,
  mode,
  cameraMode,
  backend,
  inputSource,
  terrainJson,
  obstaclesJson,
  worldVersion,
  targetZone,
  onOpenSettings,
  onReset,
}) => {
  const lowBattery = telemetry.batteryPct <= 20;
  const critBattery = telemetry.batteryPct <= 10;
  const speedKmh = telemetry.speedMs * 3.6;

  return (
    <div className="hud-root">
      {/* Top Bar: Mode, Compass, Controls */}
      <div className="hud-top">
        <div className="hud-badges">
          <span className={`hud-pill mode-${mode}`}>{FLIGHT_MODE_LABELS[mode]}</span>
          <span className="hud-pill">{CAMERA_MODE_LABELS[cameraMode]}</span>
          <span className="hud-pill muted">{backend.toUpperCase()}</span>
          <span className="hud-pill muted">{inputSource === 'gamepad' ? 'PAD' : 'KBD'}</span>
        </div>

        <CompassStrip headingDeg={telemetry.headingDeg} />

        <div className="hud-actions">
          <button type="button" className="hud-btn" onClick={onReset} title="Reset flight (R)">
            RESET [R]
          </button>
          <button type="button" className="hud-btn" onClick={onOpenSettings} title="Settings (Tab)">
            SETTINGS [TAB]
          </button>
        </div>
      </div>

      {/* Center Attitude Horizon */}
      {cameraMode === 'fpv' && <AttitudeHorizon pitchDeg={telemetry.pitchDeg} rollDeg={telemetry.rollDeg} />}

      {/* Warnings */}
      <div className="hud-warnings">
        {telemetry.crashed && (
          <div className="hud-alert danger">
            CRASH DETECTED — PRESS [R] TO RESET
          </div>
        )}
        {!telemetry.crashed && critBattery && (
          <div className="hud-alert danger">CRITICAL BATTERY ({telemetry.batteryPct.toFixed(0)}%)</div>
        )}
        {!telemetry.crashed && !critBattery && lowBattery && (
          <div className="hud-alert warn">LOW BATTERY ({telemetry.batteryPct.toFixed(0)}%)</div>
        )}
        {!telemetry.crashed && telemetry.nearestObstacleM < 3.5 && !telemetry.grounded && (
          <div className="hud-alert warn">PROXIMITY {telemetry.nearestObstacleM.toFixed(1)}m</div>
        )}
      </div>

      {/* Left Telemetry Column + Throttle Bar */}
      <div className="hud-left">
        <div className="hud-throttle-panel">
          <span className="hud-label">THR</span>
          <div className="hud-throttle-track">
            <div className="hud-throttle-hover-tick" />
            <div
              className="hud-throttle-fill"
              style={{ height: `${Math.max(0, Math.min(100, telemetry.throttle * 100)).toFixed(1)}%` }}
            />
          </div>
          <span className="hud-val-sm">{Math.round(telemetry.throttle * 100)}%</span>
        </div>

        <div className="hud-panel telemetry-box">
          <div className="hud-stat">
            <span className="hud-label">SPD</span>
            <span className="hud-val">{telemetry.speedMs.toFixed(1)} m/s</span>
            <span className="hud-sub">{speedKmh.toFixed(0)} km/h</span>
          </div>
          <div className="hud-stat">
            <span className="hud-label">V/S</span>
            <span className="hud-val">
              {telemetry.vSpeedMs >= 0 ? '+' : ''}
              {telemetry.vSpeedMs.toFixed(1)} m/s
            </span>
          </div>
          <div className="hud-stat">
            <span className="hud-label">AGL</span>
            <span className="hud-val">{telemetry.agl.toFixed(1)} m</span>
            <span className="hud-sub">MSL {telemetry.z.toFixed(1)} m</span>
          </div>
        </div>
      </div>

      {/* Bottom-Left Battery & Damage Bars */}
      <div className="hud-bottom-left">
        <div className="hud-panel sys-bars">
          <div className="hud-bar-row">
            <div className="hud-bar-hdr">
              <span>BAT</span>
              <span className={critBattery ? 'text-danger' : lowBattery ? 'text-warn' : ''}>
                {telemetry.batteryPct.toFixed(0)}% ({telemetry.batteryWh.toFixed(1)} Wh /{' '}
                {telemetry.powerW.toFixed(0)} W)
              </span>
            </div>
            <div className="hud-bar-track">
              <div
                className={`hud-bar-fill ${critBattery ? 'danger' : lowBattery ? 'warn' : 'ok'}`}
                style={{ width: `${Math.max(0, Math.min(100, telemetry.batteryPct)).toFixed(1)}%` }}
              />
            </div>
          </div>

          <div className="hud-bar-row">
            <div className="hud-bar-hdr">
              <span>DMG</span>
              <span className={telemetry.damagePct > 60 ? 'text-danger' : ''}>
                {telemetry.damagePct.toFixed(0)}%
              </span>
            </div>
            <div className="hud-bar-track">
              <div
                className="hud-bar-fill dmg"
                style={{ width: `${Math.max(0, Math.min(100, telemetry.damagePct)).toFixed(1)}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom-Right Minimap */}
      <div className="hud-bottom-right">
        <Minimap
          x={telemetry.x}
          y={telemetry.y}
          headingDeg={telemetry.headingDeg}
          terrainJson={terrainJson}
          obstaclesJson={obstaclesJson}
          worldVersion={worldVersion}
          targetZone={targetZone}
        />
      </div>
    </div>
  );
};
