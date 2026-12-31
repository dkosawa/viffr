import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useStableCallback } from '../ui/useStableCallback.ts';
import { CardStroke, coast } from './card-motion.ts';
import { cardCue, playCardSound, prepareSound } from './terminal-feedback.ts';
import { terminalScreens } from './terminal-copy-text.ts';

const phoneQuery = '(max-width: 600px), (max-height: 500px) and (pointer: coarse)';
function phoneSize() { return window.matchMedia(phoneQuery).matches; }
function watchSize(update: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

export function usePhoneSize() {
  return useSyncExternalStore(watchSize, phoneSize);
}

const holdDistance = 24;
const swipeDistance = 36;

export interface CardSnapshot {
  output?: string;
  resources?: string[];
  app?: { name: string; description?: string };
}
interface Preview { position: number; snapshots: Map<string, CardSnapshot>; reduced: boolean; all: boolean }

// Match the quick swipe direction. The starting point is neutral, even well away from center.
function velocity(dx: number) {
  const amount = Math.min(1, Math.max(0, (Math.abs(dx) - 10) / 60));
  return -Math.sign(dx) * (amount + 2.6 * amount * amount);
}

// Observe before xterm's touch handler. Only claim a horizontal gesture, leaving
// vertical scrolling, long-press selection, dictation and pinch zoom intact.
export function useCardSwipe(root: RefObject<HTMLElement | null>, ids: string[], index: number, cycle: (step: number) => void, canSwipe: boolean) {
  const [preview, setPreview] = useState<Preview>();
  const dialog = useRef<HTMLDialogElement>(null);
  const openCards = useRef((_all: boolean, _position: number) => {});
  const dismiss = useRef(() => {});
  const turn = useStableCallback(cycle);
  const order = JSON.stringify(ids);
  useEffect(() => {
    const area = root.current;
    const reel = dialog.current;
    if (!area || !reel) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let start: { id: number; x: number; y: number; card?: HTMLElement; stroke: CardStroke; origin: number; caught: boolean; retrySound?: boolean } | undefined;
    let horizontal = false, distance = 0, step = 0;
    let hold: number | undefined, frame = 0, position = 0, previous = 0;
    let destination: number | undefined;
    let snapshots: Preview['snapshots'] | undefined, all = false;
    const stopGesture = () => {
      clearTimeout(hold);
      cancelAnimationFrame(frame); frame = 0; destination = undefined;
      start?.card?.style.removeProperty('transform');
      start?.card?.classList.remove('swiping');
      start = undefined; horizontal = false; distance = step = 0;
    };
    const reset = () => {
      stopGesture();
      // Restore focus before switching, or native dialog restoration can raise the old terminal.
      if (reel.open) reel.close();
      snapshots = undefined;
      setPreview(undefined);
    };
    dismiss.current = reset;
    const show = (next: number) => {
      if (!snapshots) return;
      if (Math.round(next) !== Math.round(position)) {
        const gesture = start;
        void cardCue('reel').then(played => { if (gesture) gesture.retrySound = !played; });
      }
      position = next;
      setPreview({ position, snapshots, reduced: reduced.matches, all });
    };
    const paint = (now: number) => {
      if (!snapshots) return;
      const seconds = Math.max(0, Math.min(.05, (now - previous) / 1000));
      previous = Math.max(previous, now);
      const nearest = Math.round(position), rate = velocity(distance);
      const next = position + (rate ? rate * seconds : (nearest - position) * (1 - Math.exp(-seconds * 22)));
      show(!rate && Math.abs(next - nearest) < .001 ? nearest : next);
      frame = rate || position !== nearest ? requestAnimationFrame(paint) : 0;
    };
    const settle = (target: number) => {
      if (target === position || reduced.matches) return show(target);
      destination = target;
      const from = position, released = performance.now();
      const glide = (now: number) => {
        const next = coast(from, target, now - released);
        show(Math.abs(next - target) < .005 ? target : next);
        frame = position === target ? 0 : requestAnimationFrame(glide);
      };
      frame = requestAnimationFrame(glide);
    };
    const snapshot = (allOpen = false) => {
      all = allOpen;
      const captured = new Map<string, CardSnapshot>();
      snapshots = captured;
      for (const node of area.querySelectorAll<HTMLElement>('.workspace-card[data-workspace-id]')) {
        const resources = Array.from(node.querySelectorAll('.card-resource-copy strong'), title => title.textContent ?? '');
        snapshots.set(node.dataset.workspaceId!, { resources });
      }
      for (const node of area.querySelectorAll<HTMLElement>('.desktop-window[data-window-id]')) {
        // Dashboard previews have a stable card key outside the app's own window IDs.
        const id = node.closest<HTMLElement>('[data-preview-id]')?.dataset.previewId ?? node.dataset.windowId!;
        if (!ids.includes(id)) continue;
        const screen = node.querySelector<HTMLElement>('.terminal-screen');
        const output = screen && terminalScreens.get(screen)?.();
        if (typeof output === 'string') captured.set(id, { output });
        else if (output) void output.then(value => {
          if (captured !== snapshots) return;
          captured.set(id, { output: value });
          show(position);
        }, () => { /* The terminal may have disconnected during a refresh. */ });
        // Read only the host's app title bar. Never reload or inspect the app iframe.
        const title = node.querySelector('.vapp-toolbar .vapp-title');
        const name = title?.querySelector('strong')?.textContent;
        if (name) snapshots.set(id, { app: { name, description: title?.querySelector('span')?.textContent ?? undefined } });
      }
      position = 0;
    };
    openCards.current = (allOpen, offset) => {
      void prepareSound('cardSounds');
      stopGesture();
      snapshot(allOpen);
      // Opening the reel or changing scope can move the index without changing cards.
      position = offset;
      show(position);
    };
    const browse = () => {
      if (!start?.card || !step || start.card.querySelector('.terminal-copy-view')) return reset();
      snapshot();
      // Start with the same neighbor as a quick swipe, then keep turning.
      show(step);
      previous = performance.now() + 220;
      frame = requestAnimationFrame(paint);
    };
    // Browser chrome, keyboard resizes and interrupted touches can stop a
    // stroke. Only a deliberate selection or dismissal should leave card view.
    const pause = () => {
      stopGesture();
      if (snapshots) show(Math.round(position));
    };
    const down = (event: TouchEvent) => {
      if (event.touches.length !== 1) return pause();
      const target = event.target;
      if (!(target instanceof Element)) return;
      const touch = event.touches[0]!;
      const point = { id: touch.identifier, x: touch.clientX, y: touch.clientY,
        origin: Math.round(position), caught: destination !== undefined && Math.abs(position - destination) > .05,
        stroke: new CardStroke(event.timeStamp) };
      if (snapshots) {
        if (!reel.contains(target) || target.closest('.reel-scope')) return;
        stopGesture();
        if (!point.caught) show(point.origin);
        start = point;
        return;
      }
      if (!canSwipe) return;
      // The bar is a safe place to swipe even when the app owns its own gestures.
      const trigger = target.closest<HTMLElement>('.reel-trigger');
      if (trigger && trigger.parentElement === reel.parentElement) {
        start = { ...point, card: trigger };
        return;
      }
      if (!area.contains(target)) return;
      const workspace = target.closest<HTMLElement>('.workspace-card[data-workspace-id]');
      if (workspace && workspace.dataset.workspaceId === ids[index]) {
        if (!target.closest('.card-footer, .workspace-drag-handle, .card-connection, input, textarea, [role=menu]'))
          start = { ...point, card: workspace };
        return;
      }
      if (!target.closest('.terminal-screen, .terminal-chat, .terminal-card .window-title') || target.closest('button, .window-actions')) return;
      const win = target.closest<HTMLElement>('.desktop-window');
      const card = win?.closest<HTMLElement>('.terminal-card') ?? win;
      if (!card || (card.dataset.previewId ?? win?.dataset.windowId) !== ids[index]) return;
      start = { ...point, card };
    };
    const move = (event: TouchEvent) => {
      if (!start) return;
      const touch = event.touches[0];
      if (!touch || event.touches.length !== 1 || touch.identifier !== start.id || start.card?.querySelector('.terminal-copy-view')) return pause();
      const dx = touch.clientX - start.x, dy = touch.clientY - start.y;
      if (!horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (Math.abs(dx) <= Math.abs(dy) * 1.15) {
          if (snapshots && event.cancelable) event.preventDefault();
          return pause();
        }
        horizontal = true;
        void prepareSound('cardSounds');
        start.card?.classList.add('swiping');
      }
      if (event.cancelable) event.preventDefault();
      const delta = dx - distance;
      distance = dx;
      start.stroke.move(dx, event.timeStamp);
      if (snapshots) {
        if (!start.card) {
          // Subsequent strokes follow the thumb directly. Holding still off
          // center resumes continuous cycling without a second entry gesture.
          show(position - delta / 160);
          previous = performance.now() + 140;
        } else if (!frame) previous = performance.now();
        if (!frame) frame = requestAnimationFrame(paint);
        return;
      }
      const next = Math.abs(dx) >= holdDistance ? -Math.sign(dx) : 0;
      if (next !== step) {
        clearTimeout(hold);
        step = next;
        if (step) hold = window.setTimeout(browse, 300);
      }
      if (start.card && !start.card.matches('.reel-trigger') && !reduced.matches) {
        start.card.style.transform = `translate3d(${dx * .84}px,0,0) rotate(${dx / area.clientWidth * 6}deg)`;
      }
    };
    const up = (event: TouchEvent) => {
      if (!start) return;
      const gesture = start;
      const moved = horizontal;
      const offset = Math.abs(distance) >= swipeDistance ? step : 0;
      stopGesture();
      if (!moved && !gesture.caught) return; // Let a deliberate tap open the card.
      if (event.cancelable) event.preventDefault();
      if (snapshots) {
        // Some phone browsers only allow audio on release. Retry the last missed tick once.
        if (gesture.retrySound) void playCardSound('step');
        else void prepareSound('cardSounds');
        settle(gesture.stroke.landing(event.timeStamp, gesture.origin, position, !gesture.card, reduced.matches));
      } else if (offset) turn(offset);
    };
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    // A second finger can land outside the terminal, including on the preview.
    document.addEventListener('touchstart', down, { ...options, passive: true });
    // The first touch stays on the terminal. Later strokes target the dialog.
    const regions: HTMLElement[] = area.contains(reel) ? [area] : [area, reel.parentElement!];
    for (const region of regions) {
      region.addEventListener('touchmove', move, { ...options, passive: false });
      region.addEventListener('touchend', up, { ...options, passive: false });
      region.addEventListener('touchcancel', pause, options);
    }
    window.addEventListener('blur', pause, { signal: controller.signal });
    window.addEventListener('resize', pause, options);
    document.addEventListener('visibilitychange', pause, options);
    return () => { controller.abort(); reset(); };
  }, [root, order, index, turn, canSwipe]);
  const open = !!preview;
  useEffect(() => {
    const reel = dialog.current;
    if (!reel || !open) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && root.current?.contains(focused)) focused.blur();
    reel.showModal();
    return () => reel.close();
  }, [open, root]);
  return { preview, dialog, dismiss: () => dismiss.current(), browse: (all = false, offset = 0) => openCards.current(all, offset) };
}
