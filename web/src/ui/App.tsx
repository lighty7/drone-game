import React from 'react';
import { HudOverlay, type MissionHudView, type TelemetryView } from '../hud/HudOverlay';
import type {
  AppSettings,
  CameraMode,
  HintTier,
  SimBackend,
  TargetZone,
} from '../sim/protocol';
import type { ContractResult, ContractSpec } from '../game/contracts';
import type { WorldMeta } from '../game/world';
import { BriefingModal } from './BriefingModal';
import { ContractBoard } from './ContractBoard';
import { LoadingOverlay } from './LoadingOverlay';
import { ResultScreen } from './ResultScreen';
import { SettingsPanel } from './SettingsPanel';

export interface AppProps {
  telemetry: TelemetryView;
  mission: MissionHudView;
  settings: AppSettings;
  cameraMode: CameraMode;
  backend: SimBackend;
  inputSource: 'keyboard' | 'gamepad';
  terrainJson: string;
  obstaclesJson: string;
  worldVersion: number;
  fogResetKey: number;
  worldMeta: WorldMeta | null;
  loadingStage: string;
  currentSeed: number;
  contracts: ContractSpec[];
  selectedContract: ContractSpec | null;
  lastResult: ContractResult | null;
  targetZone: TargetZone | null;
  settingsOpen: boolean;
  onSettingsChange: (next: AppSettings) => void;
  onSettingsToggle: (open: boolean) => void;
  onResetDefaults: () => void;
  onResetFlight: () => void;
  onSelectContract: (contract: ContractSpec) => void;
  onRefreshContracts: () => void;
  onRegenerateWorld: (nextSeed: number) => void;
  onHintTierChange: (tier: HintTier) => void;
  onStartContract: () => void;
  onBackToBoard: () => void;
  onRetryContract: () => void;
  onFreeFlight: () => void;
  onToggleAudioMute: () => void;
  onToggleMinimapRotate: () => void;
}

export const App: React.FC<AppProps> = ({
  telemetry,
  mission,
  settings,
  cameraMode,
  backend,
  inputSource,
  terrainJson,
  obstaclesJson,
  worldVersion,
  fogResetKey,
  worldMeta,
  loadingStage,
  currentSeed,
  contracts,
  selectedContract,
  lastResult,
  targetZone,
  settingsOpen,
  onSettingsChange,
  onSettingsToggle,
  onResetDefaults,
  onResetFlight,
  onSelectContract,
  onRefreshContracts,
  onRegenerateWorld,
  onHintTierChange,
  onStartContract,
  onBackToBoard,
  onRetryContract,
  onFreeFlight,
  onToggleAudioMute,
  onToggleMinimapRotate,
}) => {
  const showBoard = mission.phase === 'board' && !settingsOpen;
  const showBriefing = mission.phase === 'briefing' && !settingsOpen;
  const showResult =
    (mission.phase === 'delivered' || mission.phase === 'failed') && !settingsOpen;

  return (
    <>
      {mission.phase !== 'loading' && (
        <HudOverlay
          telemetry={telemetry}
          mission={mission}
          mode={settings.mode}
          cameraMode={cameraMode}
          backend={backend}
          inputSource={inputSource}
          hintTier={settings.hintTier}
          audioMuted={settings.audioMuted}
          minimapRotating={settings.minimapRotating}
          terrainJson={terrainJson}
          obstaclesJson={obstaclesJson}
          worldVersion={worldVersion}
          fogResetKey={fogResetKey}
          lake={worldMeta?.lake ?? null}
          targetZone={targetZone}
          onOpenSettings={() => onSettingsToggle(true)}
          onOpenBoard={onBackToBoard}
          onToggleAudioMute={onToggleAudioMute}
          onToggleMinimapRotate={onToggleMinimapRotate}
          onReset={onResetFlight}
        />
      )}

      <LoadingOverlay
        open={mission.phase === 'loading'}
        seed={currentSeed}
        stage={loadingStage}
      />

      <ContractBoard
        open={showBoard}
        worldMeta={worldMeta}
        contracts={contracts}
        hintTier={settings.hintTier}
        onSelectContract={onSelectContract}
        onRefreshContracts={onRefreshContracts}
        onRegenerateWorld={onRegenerateWorld}
        onHintTierChange={onHintTierChange}
        onOpenSettings={() => onSettingsToggle(true)}
        onFreeFlight={onFreeFlight}
      />

      <BriefingModal
        open={showBriefing}
        contract={selectedContract}
        hintTier={settings.hintTier}
        onStart={onStartContract}
        onBack={onBackToBoard}
      />

      <ResultScreen
        open={showResult}
        result={lastResult}
        onRetry={onRetryContract}
        onBackToBoard={onBackToBoard}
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
