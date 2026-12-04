import React from 'react';

interface LoadingOverlayProps {
  open: boolean;
  seed: number;
  stage: string;
}

export const LoadingOverlay: React.FC<LoadingOverlayProps> = ({ open, seed, stage }) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop">
      <div className="loading-card">
        <div className="loading-title">INITIALIZING SECTOR</div>
        <div className="loading-stage">{stage}</div>
        <div className="loading-meta">WORLD SEED: {seed}</div>
        <div className="loading-bar-track">
          <div className="loading-bar-indeterminate" />
        </div>
      </div>
    </div>
  );
};
