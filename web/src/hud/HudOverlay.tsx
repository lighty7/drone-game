import React from 'react';
import {
  CAMERA_MODE_LABELS,
  FLIGHT_MODE_LABELS,
  HINT_TIER_LABELS,
  type CameraMode,
  type FlightMode,
  type HintTier,
  type SimBackend,
  type TargetZone,
} from '../sim/protocol';
import {
  PAD_HOLD_REQUIRED_S,
  formatDistanceBand,
  type GamePhase,
} from '../game/contracts';
import type { WorldMeta } from '../game/world';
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
  lastImpactSpeed: number;
}

export interface MissionHudView {
  phase: GamePhase;
  objectiveText: string;
  landmarkHint: string;
  distanceToPadM: number | null;
  remainingSec: number | null;
  payloadMassKg: number;
  payloadLoaded: boolean;
  holdSec: number;
  targetBearingDeg: number | null;
  targetExactBearing: boolean;
}

interface HudOverlayProps {
  telemetry: TelemetryView;
  mission: MissionHudView;
  mode: FlightMode;
  cameraMode: CameraMode;
  backend: SimBackend;
  inputSource: 'keyboard' | 'gamepad' | 'touch';
  borderWarning?: { outside: boolean; countdownSec: number | null };
  hintTier: HintTier;
  audioMuted: boolean;
  minimapRotating: boolean;
  terrainJson: string;
  obstaclesJson: string;
  worldVersion: number;
  fogResetKey: number;
  lake: WorldMeta['lake'] | null;
  targetZone: TargetZone | null;
  onOpenSettings: () => void;
  onOpenPause?: () => void;
  onOpenBoard: () => void;
  onToggleAudioMute: () => void;
  onToggleMinimapRotate: () => void;
  onReset: () => void;
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  telemetry,
  mission,
  mode,
  cameraMode,
  backend,
  inputSource,
  borderWarning,
  hintTier,
  audioMuted,
  minimapRotating,
  terrainJson,
  obstaclesJson,
  worldVersion,
  fogResetKey,
  lake,
  targetZone,
  onOpenSettings,
  onOpenPause,
  onOpenBoard,
  onToggleAudioMute,
  onToggleMinimapRotate,
  onReset,
}) => {
  const lowBattery = telemetry.batteryPct <= 20;
  const critBattery = telemetry.batteryPct <= 10;
  const speedKmh = telemetry.speedMs * 3.6;
  const lowTime = mission.remainingSec !== null && mission.remainingSec <= 30;
  const critTime = mission.remainingSec !== null && mission.remainingSec <= 12;
  const holdPct = Math.min(100, (mission.holdSec / PAD_HOLD_REQUIRED_S) * 100);
  const inFlightMission = mission.phase === 'fly_pickup' || mission.phase === 'fly_delivery';

  return (
    <div className="hud-root">
      {/* Top Bar: Mode, Compass, Controls */}
      <div className="hud-top">
        <div className="hud-badges">
          <span className={`hud-pill mode-${mode}`}>{FLIGHT_MODE_LABELS[mode]}</span>
          <span className="hud-pill">{CAMERA_MODE_LABELS[cameraMode]}</span>
          <span className="hud-pill muted">{backend.toUpperCase()}</span>
          <span className="hud-pill muted">{inputSource === 'gamepad' ? 'PAD' : inputSource === 'touch' ? 'TCH' : 'KBD'}</span>
          <span className="hud-pill muted">{HINT_TIER_LABELS[hintTier]}</span>
        </div>

        <CompassStrip
          headingDeg={telemetry.headingDeg}
          targetBearingDeg={mission.targetBearingDeg}
          targetExact={mission.targetExactBearing}
        />

        <div className="hud-actions">
          <button
            type="button"
            className={`hud-btn ${audioMuted ? '' : 'active'}`}
            onClick={onToggleAudioMute}
            title="Toggle proximity ping audio"
          >
            {audioMuted ? 'PING: OFF' : 'PING: ON'}
          </button>
          <button
            type="button"
            className="hud-btn"
            onClick={onOpenBoard}
            title="Open Contract Board"
          >
            CONTRACTS
          </button>
          <button type="button" className="hud-btn" onClick={onReset} title="Reset flight (R)">
            RESET [R]
          </button>
          <button type="button" className="hud-btn" onClick={onOpenSettings} title="Settings (Tab)">
            SETTINGS [TAB]
          </button>
          {onOpenPause && (
            <button type="button" className="hud-btn" onClick={onOpenPause} title="Pause Menu (Esc)">
              PAUSE [ESC]
            </button>
          )}
        </div>
      </div>

      {/* Dense Mission Strip */}
      {inFlightMission && (
        <div className="hud-mission-bar">
          <div className="hud-mission-cell primary">
            <span className="hud-label">OBJECTIVE</span>
            <span className="hud-mission-val">{mission.objectiveText}</span>
            {mission.landmarkHint && (
              <span className="hud-mission-hint">HINT: {mission.landmarkHint}</span>
            )}
          </div>

          <div className="hud-mission-cell">
            <span className="hud-label">DISTANCE</span>
            <span className="hud-mission-val">
              {mission.distanceToPadM !== null ? formatDistanceBand(mission.distanceToPadM) : '--'}
            </span>
          </div>

          <div className="hud-mission-cell">
            <span className="hud-label">TIMER</span>
            <span
              className={`hud-mission-val ${critTime ? 'text-danger' : lowTime ? 'text-warn' : ''}`}
            >
              {mission.remainingSec !== null ? formatTimer(mission.remainingSec) : '--:--'}
            </span>
          </div>

          <div className="hud-mission-cell">
            <span className="hud-label">PAYLOAD</span>
            <span className="hud-mission-val">
              {mission.payloadLoaded
                ? `${mission.payloadMassKg.toFixed(1)} kg (LOADED)`
                : `0.0 / ${mission.payloadMassKg.toFixed(1)} kg`}
            </span>
          </div>

          {mission.holdSec > 0 && (
            <div className="hud-mission-hold">
              <div className="hud-mission-hold-text">
                {mission.phase === 'fly_pickup' ? 'LOADING CARGO' : 'RELEASING CARGO'}{' '}
                {mission.holdSec.toFixed(1)}/{PAD_HOLD_REQUIRED_S.toFixed(1)}s
              </div>
              <div className="hud-bar-track">
                <div className="hud-bar-fill ok" style={{ width: `${holdPct.toFixed(1)}%` }} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Center Attitude Horizon */}
      {cameraMode === 'fpv' && <AttitudeHorizon pitchDeg={telemetry.pitchDeg} rollDeg={telemetry.rollDeg} />}

      {/* Warnings */}
      <div className="hud-warnings">
        {telemetry.crashed && (
          <div className="hud-alert danger">
            CRASH DETECTED - PRESS [R] TO RESET
          </div>
        )}
        {!telemetry.crashed && borderWarning?.outside && (
          <div className="hud-alert danger">
            RETURN TO AREA
            {borderWarning.countdownSec !== null
              ? ` - ${Math.ceil(borderWarning.countdownSec)}s`
              : ''}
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
          fogResetKey={fogResetKey}
          lake={lake}
          targetZone={targetZone}
          rotating={minimapRotating}
          onToggleRotate={onToggleMinimapRotate}
        />
      </div>
    </div>
  );
};
