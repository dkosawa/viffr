import type { CSSProperties } from 'react';
import { defaultBackdrop } from '../../../../packages/appearance/index.ts';
import type { Backdrop as BackdropSettings } from '../../../../packages/appearance/index.ts';
import { hostWorkspaceId, useAppearance, useBackdropImage } from './useAppearance.ts';
import './backdrop.css';

/**
 * Draws a backdrop behind its positioned parent. Built-in scenes are CSS layers tinted by `--hue`;
 * motion only transforms layers, so it stays on the compositor. `workspaceId` locates a stored image's host.
 */
export function Backdrop({ backdrop, workspaceId }: { backdrop: BackdropSettings; workspaceId: string | null }) {
  const image = useBackdropImage(workspaceId, backdrop.scene === 'image' ? backdrop.imageId : undefined);
  // An image that is still loading or missing falls back to the default scene's look.
  const scene = backdrop.scene === 'image' && !image ? defaultBackdrop().scene : backdrop.scene;
  const style = { '--hue': backdrop.hue, '--dim': backdrop.dim / 100, ...(image ? { '--image': `url("${image}")` } : {}) } as CSSProperties;
  return <div className={`backdrop backdrop-${scene}${backdrop.motion ? ' is-moving' : ''}`} style={style} aria-hidden="true">
    <div className="backdrop-layer backdrop-far"/><div className="backdrop-layer backdrop-near"/><div className="backdrop-layer backdrop-glow"/>
  </div>;
}
/** The dashboard's backdrop from this computer's host. */
export function DashboardBackdrop() {
  const { settings } = useAppearance(null);
  return <Backdrop backdrop={settings.dashboard} workspaceId={null}/>;
}
/** A workspace's own backdrop from its host, or the dashboard's when it hasn't chosen one. */
export function WorkspaceBackdrop({ workspaceId }: { workspaceId: string }) {
  const own = useAppearance(workspaceId), dashboard = useAppearance(null);
  const backdrop = own.settings.workspaces[hostWorkspaceId(workspaceId)];
  return backdrop ? <Backdrop backdrop={backdrop} workspaceId={workspaceId}/> : <Backdrop backdrop={dashboard.settings.dashboard} workspaceId={null}/>;
}
