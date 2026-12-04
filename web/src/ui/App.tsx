import React from 'react';
import { HudOverlay, type MissionHudView, type TelemetryView } from '../hud/HudOverlay';
import { CombatHud } from '../hud/CombatHud';
import type { CombatHudView, CombatResult, Difficulty } from '../game/combat';
import { CombatResultScreen, CombatSetupModal } from './CombatModals';
import type {
  AppSettings,
  CameraMode,
  ForestDensity,
  HintTier,
  SimBackend,
  TargetZone,
  TimeOfDay,
} from '../sim/protocol';
import type { ContractResult, ContractSpec } from '../game/contracts';
import type { WorldMeta } from '../game/world';
import { BriefingModal } from './BriefingModal';
import { ContractBoard } from './ContractBoard';
import { ControlsGuideModal } from './ControlsGuideModal';
import { CreditsModal } from './CreditsModal';
import { FreeFlightModal } from './FreeFlightModal';
import { LoadingOverlay } from './LoadingOverlay';
import { PauseMenu } from './PauseMenu';
import { ResultScreen } from './ResultScreen';
import { SettingsPanel, type SettingsTab } from './SettingsPanel';
import { TitleScreen } from './TitleScreen';
import { TouchControls, type TouchAxes } from './TouchControls';

export interface AppProps {
  version: string;
  telemetry: TelemetryView;
  mission: MissionHudView;
  settings: AppSettings;
  cameraMode: CameraMode;
  backend: SimBackend;
  inputSource: 'keyboard' | 'gamepad' | 'touch';
  gyroStatus: 'off' | 'pending' | 'live' | 'unavailable' | 'denied';
  borderWarning: { outside: boolean; countdownSec: number | null };
  onTouchVisible: (visible: boolean) => void;
  onGyroRecalibrate: () => void;
  terrainJson: string;
  obstaclesJson: string;
  worldVersion: number;
  fogResetKey: number;
  worldMeta: WorldMeta | null;
  worldReady: boolean;
  loadingStage: string;
  currentSeed: number;
  contracts: ContractSpec[];
  selectedContract: ContractSpec | null;
  lastResult: ContractResult | null;
  targetZone: TargetZone | null;
  pauseOpen: boolean;
  settingsOpen: boolean;
  settingsInitialTab: SettingsTab;
  controlsGuideOpen: boolean;
  creditsOpen: boolean;
  freeFlightSetupOpen: boolean;
  combatSetupOpen: boolean;
  combatDifficulty: Difficulty;
  combatView: CombatHudView;
  combatResult: CombatResult | null;
  onSettingsChange: (next: AppSettings) => void;
  onSettingsToggle: (open: boolean, tab?: SettingsTab) => void;
  onPauseToggle: (open: boolean) => void;
  onControlsGuideToggle: (open: boolean) => void;
  onCreditsToggle: (open: boolean) => void;
  onFreeFlightSetupToggle: (open: boolean) => void;
  onCombatSetupToggle: (open: boolean) => void;
  onLaunchCombat: (difficulty: Difficulty) => void;
  onRetryCombat: () => void;
  onCombatFire: (held: boolean) => void;
  onCombatMissile: () => void;
  onCombatFlare: () => void;
  onCaptureKeyChange: (capturing: boolean) => void;
  onResetDefaults: () => void;
  onResetFlight: () => void;
  onTouchAxes: (axes: TouchAxes | null) => void;
  onCameraCycle: () => void;
  onModeCycle: () => void;
  onPlayFromTitle: () => void;
  onQuitToTitle: () => void;
  onSelectContract: (contract: ContractSpec) => void;
  onRefreshContracts: () => void;
  onRegenerateWorld: (nextSeed: number) => void;
  onHintTierChange: (tier: HintTier) => void;
  onStartContract: () => void;
  onBackToBoard: () => void;
  onRetryContract: () => void;
  onFreeFlight: () => void;
  onLaunchCustomFreeFlight: (
    seed: number,
    forestDensity: ForestDensity,
    timeOfDay: TimeOfDay,
  ) => void;
  onToggleAudioMute: () => void;
  onToggleMinimapRotate: () => void;
  onHoverBlip: () => void;
  onClickBlip: () => void;
  onBackBlip: () => void;
  onLockedBlip: () => void;
  onUnlockAudio: () => void;
}

export const App: React.FC<AppProps> = ({
  version,
  telemetry,
  mission,
  settings,
  cameraMode,
  backend,
  inputSource,
  gyroStatus,
  borderWarning,
  onTouchVisible,
  onGyroRecalibrate,
  terrainJson,
  obstaclesJson,
  worldVersion,
  fogResetKey,
  worldMeta,
  worldReady,
  loadingStage,
  currentSeed,
  contracts,
  selectedContract,
  lastResult,
  targetZone,
  pauseOpen,
  settingsOpen,
  settingsInitialTab,
  controlsGuideOpen,
  creditsOpen,
  freeFlightSetupOpen,
  combatSetupOpen,
  combatDifficulty,
  combatView,
  combatResult,
  onSettingsChange,
  onSettingsToggle,
  onPauseToggle,
  onControlsGuideToggle,
  onCreditsToggle,
  onFreeFlightSetupToggle,
  onCombatSetupToggle,
  onLaunchCombat,
  onRetryCombat,
  onCombatFire,
  onCombatMissile,
  onCombatFlare,
  onCaptureKeyChange,
  onResetDefaults,
  onResetFlight,
  onTouchAxes,
  onCameraCycle,
  onModeCycle,
  onPlayFromTitle,
  onQuitToTitle,
  onSelectContract,
  onRefreshContracts,
  onRegenerateWorld,
  onHintTierChange,
  onStartContract,
  onBackToBoard,
  onRetryContract,
  onFreeFlight,
  onLaunchCustomFreeFlight,
  onToggleAudioMute,
  onToggleMinimapRotate,
  onHoverBlip,
  onClickBlip,
  onBackBlip,
  onLockedBlip,
  onUnlockAudio,
}) => {
  const anySubModalOpen =
    settingsOpen || controlsGuideOpen || creditsOpen || freeFlightSetupOpen || combatSetupOpen;

  const showTitle = mission.phase === 'title' && !anySubModalOpen;
  const showBoard = mission.phase === 'board' && !anySubModalOpen;
  const showBriefing = mission.phase === 'briefing' && !anySubModalOpen;
  const showResult =
    (mission.phase === 'delivered' || mission.phase === 'failed') && !anySubModalOpen;
  const showPause =
    pauseOpen &&
    !anySubModalOpen &&
    (mission.phase === 'fly_pickup' ||
      mission.phase === 'fly_delivery' ||
      mission.phase === 'free_flight' ||
      mission.phase === 'combat');
  const inFlightPhase =
    mission.phase === 'fly_pickup' ||
    mission.phase === 'fly_delivery' ||
    mission.phase === 'free_flight' ||
    mission.phase === 'combat';
  const showCombatResult = mission.phase === 'combat_over' && !anySubModalOpen;
  const showTouch = inFlightPhase && !pauseOpen && !anySubModalOpen;
  const showHud = mission.phase !== 'loading' && mission.phase !== 'title';

  return (
    <>
      {showHud && (
        <HudOverlay
          telemetry={telemetry}
          mission={mission}
          mode={settings.mode}
          cameraMode={cameraMode}
          backend={backend}
          inputSource={inputSource}
          borderWarning={borderWarning}
          hintTier={settings.hintTier}
          audioMuted={settings.audioMuted}
          minimapRotating={settings.minimapRotating}
          terrainJson={terrainJson}
          obstaclesJson={obstaclesJson}
          worldVersion={worldVersion}
          fogResetKey={fogResetKey}
          lake={worldMeta?.lake ?? null}
          targetZone={targetZone}
          onOpenSettings={() => {
            onClickBlip();
            onSettingsToggle(true, 'handling');
          }}
          onOpenPause={() => {
            onClickBlip();
            onPauseToggle(true);
          }}
          onOpenBoard={() => {
            onClickBlip();
            onBackToBoard();
          }}
          onToggleAudioMute={onToggleAudioMute}
          onToggleMinimapRotate={onToggleMinimapRotate}
          onReset={onResetFlight}
        />
      )}

      {(mission.phase === 'combat' || mission.phase === 'combat_over') && (
        <CombatHud view={combatView} damagePct={telemetry.damagePct} />
      )}

      <TouchControls
        combat={mission.phase === 'combat'}
        onFire={onCombatFire}
        onMissile={onCombatMissile}
        onFlare={onCombatFlare}
        active={showTouch}
        setting={settings.touchControls}
        mode={settings.mode}
        cameraMode={cameraMode}
        gyroEnabled={settings.gyroEnabled}
        gyroStatus={gyroStatus}
        onVisibleChange={onTouchVisible}
        onGyroRecalibrate={onGyroRecalibrate}
        onAxes={onTouchAxes}
        onPause={() => onPauseToggle(true)}
        onCameraCycle={onCameraCycle}
        onModeCycle={onModeCycle}
        onReset={onResetFlight}
      />

      <TitleScreen
        open={showTitle}
        version={version}
        worldReady={worldReady}
        loadingStage={loadingStage}
        seed={currentSeed}
        backend={backend}
        audioMuted={settings.audioMuted}
        onPlay={onPlayFromTitle}
        onFreeFlight={() => onFreeFlightSetupToggle(true)}
        onCombat={() => onCombatSetupToggle(true)}
        onSettings={() => onSettingsToggle(true, 'controls')}
        onControls={() => onControlsGuideToggle(true)}
        onCredits={() => onCreditsToggle(true)}
        onQuit={onQuitToTitle}
        onToggleMute={onToggleAudioMute}
        onHoverBlip={onHoverBlip}
        onClickBlip={onClickBlip}
        onLockedBlip={onLockedBlip}
        onUnlockAudio={onUnlockAudio}
      />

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
        onSelectContract={(c) => {
          onClickBlip();
          onSelectContract(c);
        }}
        onRefreshContracts={() => {
          onClickBlip();
          onRefreshContracts();
        }}
        onRegenerateWorld={(s) => {
          onClickBlip();
          onRegenerateWorld(s);
        }}
        onHintTierChange={(t) => {
          onClickBlip();
          onHintTierChange(t);
        }}
        onOpenSettings={() => {
          onClickBlip();
          onSettingsToggle(true, 'navigation');
        }}
        onFreeFlight={() => {
          onClickBlip();
          onFreeFlight();
        }}
        onBackToTitle={() => {
          onBackBlip();
          onQuitToTitle();
        }}
      />

      <BriefingModal
        open={showBriefing}
        contract={selectedContract}
        hintTier={settings.hintTier}
        onStart={() => {
          onClickBlip();
          onStartContract();
        }}
        onBack={() => {
          onBackBlip();
          onBackToBoard();
        }}
      />

      <ResultScreen
        open={showResult}
        result={lastResult}
        onRetry={() => {
          onClickBlip();
          onRetryContract();
        }}
        onBackToBoard={() => {
          onClickBlip();
          onBackToBoard();
        }}
      />

      <PauseMenu
        open={showPause}
        isContract={
          selectedContract !== null && mission.phase !== 'free_flight' && mission.phase !== 'combat'
        }
        contractTitle={selectedContract?.title ?? null}
        onResume={() => onPauseToggle(false)}
        onRestart={() => {
          onPauseToggle(false);
          onResetFlight();
        }}
        onSettings={() => onSettingsToggle(true, 'handling')}
        onControls={() => onControlsGuideToggle(true)}
        onQuitToTitle={onQuitToTitle}
        onHoverBlip={onHoverBlip}
        onClickBlip={onClickBlip}
        onBackBlip={onBackBlip}
        onUnlockAudio={onUnlockAudio}
      />

      <CombatSetupModal
        open={combatSetupOpen}
        difficulty={combatDifficulty}
        onLaunch={onLaunchCombat}
        onBack={() => onCombatSetupToggle(false)}
        onClickBlip={onClickBlip}
        onBackBlip={onBackBlip}
      />

      <CombatResultScreen
        open={showCombatResult}
        result={combatResult}
        onRetry={() => {
          onClickBlip();
          onRetryCombat();
        }}
        onQuit={() => {
          onBackBlip();
          onQuitToTitle();
        }}
      />

      <FreeFlightModal
        open={freeFlightSetupOpen}
        currentSeed={currentSeed}
        forestDensity={settings.freeFlightForestDensity}
        timeOfDay={settings.freeFlightTimeOfDay}
        onLaunch={onLaunchCustomFreeFlight}
        onBack={() => onFreeFlightSetupToggle(false)}
        onClickBlip={onClickBlip}
        onBackBlip={onBackBlip}
      />

      <ControlsGuideModal
        open={controlsGuideOpen}
        keybinds={settings.keybinds}
        onClose={() => onControlsGuideToggle(false)}
        onOpenRebind={() => {
          onControlsGuideToggle(false);
          onSettingsToggle(true, 'controls');
        }}
        onClickBlip={onClickBlip}
        onBackBlip={onBackBlip}
      />

      <CreditsModal
        open={creditsOpen}
        version={version}
        onClose={() => onCreditsToggle(false)}
        onBackBlip={onBackBlip}
      />

      <SettingsPanel
        open={settingsOpen}
        initialTab={settingsInitialTab}
        settings={settings}
        onChange={onSettingsChange}
        onClose={() => onSettingsToggle(false)}
        onResetDefaults={onResetDefaults}
        gyroStatus={gyroStatus}
        onGyroRecalibrate={onGyroRecalibrate}
        onCaptureKeyChange={onCaptureKeyChange}
        onClickBlip={onClickBlip}
        onBackBlip={onBackBlip}
      />
    </>
  );
};
