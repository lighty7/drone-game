import React, { useMemo } from 'react';
import { useVerticalMenuNav } from '../input/menuNav';

interface PauseMenuProps {
  open: boolean;
  isContract: boolean;
  contractTitle: string | null;
  onResume: () => void;
  onRestart: () => void;
  onSettings: () => void;
  onControls: () => void;
  onQuitToTitle: () => void;
  onHoverBlip: () => void;
  onClickBlip: () => void;
  onBackBlip: () => void;
  onUnlockAudio: () => void;
}

export const PauseMenu: React.FC<PauseMenuProps> = ({
  open,
  isContract,
  contractTitle,
  onResume,
  onRestart,
  onSettings,
  onControls,
  onQuitToTitle,
  onHoverBlip,
  onClickBlip,
  onBackBlip,
  onUnlockAudio,
}) => {
  const items = useMemo(
    () => [
      { id: 'resume', label: 'Resume' },
      { id: 'restart', label: isContract ? 'Restart contract' : 'Restart flight' },
      { id: 'settings', label: 'Settings' },
      { id: 'controls', label: 'Controls' },
      { id: 'quit', label: 'Quit to title' },
    ],
    [isContract],
  );

  const activate = (idx: number) => {
    const item = items[idx];
    if (!item) return;
    if (item.id === 'resume') {
      onBackBlip();
      onResume();
      return;
    }
    onClickBlip();
    if (item.id === 'restart') onRestart();
    else if (item.id === 'settings') onSettings();
    else if (item.id === 'controls') onControls();
    else if (item.id === 'quit') onQuitToTitle();
  };

  const { selectedIndex, setSelectedIndex } = useVerticalMenuNav({
    active: open,
    itemCount: items.length,
    onActivate: activate,
    onHover: onHoverBlip,
    onBack: () => {
      onBackBlip();
      onResume();
    },
    onUnlockAudio,
  });

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Simulation Paused">
      <div className="pause-modal screen-fade" onClick={(e) => e.stopPropagation()}>
        <div className="settings-hdr">
          <div>
            <h2>SIMULATION PAUSED</h2>
            <div className="board-sub">
              {isContract && contractTitle ? `ACTIVE CONTRACT: ${contractTitle}` : 'FREE FLIGHT MODE'} | WORKER HALTED
            </div>
          </div>
          <span className="title-tag">ESC</span>
        </div>

        <nav className="pause-nav" aria-label="Pause Menu">
          {items.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                className={`menu-item ${isSelected ? 'selected' : ''}`}
                onMouseEnter={() => {
                  onUnlockAudio();
                  if (selectedIndex !== idx) {
                    setSelectedIndex(idx);
                    onHoverBlip();
                  }
                }}
                onFocus={() => {
                  if (selectedIndex !== idx) setSelectedIndex(idx);
                }}
                onClick={() => activate(idx)}
              >
                <span className="menu-item-left">
                  <span className="menu-caret" aria-hidden="true">
                    {isSelected ? '>' : ' '}
                  </span>
                  <span className="menu-item-label">{item.label}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="help-note">
          Use Arrow Keys / WASD + Enter, Mouse, or Gamepad D-pad / A. Press ESC or B to resume.
        </div>
      </div>
    </div>
  );
};
