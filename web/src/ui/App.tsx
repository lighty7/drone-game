import React from 'react';
import { HudOverlay, type TelemetryView } from '../hud/HudOverlay';
import type {
  AppSettings,
  CameraMode,
  SimBackend,
  TargetZone,
} from '../sim/protocol';
import { SettingsPanel } from './SettingsPanel';

export interface AppProps {
  telemetry: TelemetryView;
  settings: AppSettings;
  cameraMode: CameraMode;
  backend: SimBackend;
  inputSource: 'keyboard' | 'gamepad';
  terrainJson: string;
  obstaclesJson: string;
  worldVersion: number;
  targetZone: TargetZone | null;
  settingsOpen: boolean;
  onSettingsChange: (next: AppSettings) => void;
  onSettingsToggle: (open: boolean) => void;
  onResetDefaults: () => void;
  onResetFlight: () => void;
}

export const App: React.FC<AppProps> = ({
  telemetry,
  settings,
  cameraMode,
  backend,
  inputSource,
  terrainJson,
  obstaclesJson,
  worldVersion,
  targetZone,
  settingsOpen,
  onSettingsChange,
  onSettingsToggle,
  onResetDefaults,
  onResetFlight,
}) => {
  return (
    <>
      <HudOverlay
        telemetry={telemetry}
        mode={settings.mode}
        cameraMode={cameraMode}
        backend={backend}
        inputSource={inputSource}
        terrainJson={terrainJson}
        obstaclesJson={obstaclesJson}
        worldVersion={worldVersion}
        targetZone={targetZone}
        onOpenSettings={() => onSettingsToggle(true)}
        onReset={onResetFlight}
      />
      <SettingsPanel
        open={settingsOpen}
        settings={settings}
        onChange={onSettingsChange}
        onClose={() => onSettingsToggle(false)}
        onResetDefaults={onResetDefaults}
      />
    </>
  );
};
