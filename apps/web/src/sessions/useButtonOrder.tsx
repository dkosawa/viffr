import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, HTMLAttributes, RefObject } from 'react';
import { useAppSettings } from '../apps/useAppSettings.ts';
import { LongPress } from '../ui/long-press.ts';
import { useStableCallback } from '../ui/useStableCallback.ts';
import { buttonOrder, moveButton, withOrder } from './terminal-buttons.ts';
import type { ButtonView, MovableButton } from './terminal-buttons.ts';
import { pulse } from './terminal-feedback.ts';

const selectors: Record<MovableButton, string> = {
  chat: '.terminal-mode>[role=group]', model: '.terminal-model', approve: '.terminal-auto-approval', dictate: '.terminal-dictate',
  enter: '.terminal-enter', escape: '.terminal-escape', files: '.session-files-button', commit: '.terminal-commit',
};
const ids = Object.keys(selectors) as MovableButton[];
const barOf = (element: Element) => element.closest('.terminal-view>footer,.terminal-mode');
const buttonOf = (target: EventTarget) => target instanceof Element ? ids.find(id => target.closest(selectors[id])) : undefined;

type Point = { x: number; y: number };
/** The lifted button. `slots` holds where it would sit for each place in its bar. */
interface Drag { pointer: number; id: MovableButton; from: string; element: HTMLElement; bar: Element; grab: Point; finger: Point; shift: Point; slots: { order: MovableButton[]; center: Point }[] }
const slide = (element: Element, x: number, y: number) => {
  if (!x && !y || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  element.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], { id: 'button-slide', duration: 180, easing: 'cubic-bezier(.2,.8,.3,1)' });
};

/** Hold a button to start moving, then drag. Buttons keep their place in the page and only change CSS order: Dictate can hold a recording. */
export function useButtonOrder({ view, root, blocked, onStart }: {
  view: ButtonView; root: RefObject<HTMLDivElement | null>; blocked: boolean; onStart: () => void;
}) {
  const { settings, prefer } = useAppSettings(), saved = settings.apps.terminal?.order;
  const [moving, setMoving] = useState(false), [draft, setDraft] = useState<MovableButton[]>(), [dragging, setDragging] = useState<MovableButton>(), [error, setError] = useState('');
  const order = draft ?? buttonOrder(saved, view), latest = useRef(order);
  latest.current = order;
  const drag = useRef<Drag | undefined>(undefined), before = useRef<Map<Element, DOMRect> | undefined>(undefined);
  const unsaved = useRef<{ view: ButtonView; order: MovableButton[] } | undefined>(undefined), saving = useRef(false);
  const pressed = useRef<{ pointer: number; id: MovableButton; at: Point } | undefined>(undefined);

  // One save at a time; moves made meanwhile are sent together after it.
  async function save(next: MovableButton[]) {
    remember(); unsaved.current = { view, order: next }; setDraft(next); setError('');
    if (saving.current) return;
    saving.current = true;
    try {
      while (unsaved.current) {
        const change = unsaved.current; unsaved.current = undefined;
        await prefer('terminal', ({ order: previous, ...rest }) => {
          const value = withOrder(previous, change.view, change.order);
          return value ? { ...rest, order: value } : rest;
        });
      }
    } catch (error) {
      unsaved.current = undefined;
      setError(`Not saved. ${error instanceof Error ? error.message : ''}`);
    } finally {
      saving.current = false;
      if (!drag.current) setDraft(undefined);
    }
  }
  const visible = (bar: Element) => latest.current.flatMap(id => {
    const element = bar.querySelector(selectors[id]), rect = element?.getBoundingClientRect();
    return rect?.width ? [{ id, rect }] : [];
  });
  const elements = () => ids.flatMap(id => root.current?.querySelector<HTMLElement>(selectors[id]) ?? []);
  /** Where the buttons are now, so the next order can slide them from there. */
  function remember() { before.current = new Map(elements().map(element => [element, element.getBoundingClientRect()])); }
  /** Tries every place in the bar before the next paint. The other buttons keep their relative order while one is dragged, so this holds until the drop. */
  function measure(id: MovableButton, element: HTMLElement, bar: Element): Drag['slots'] {
    const panel = root.current!, moved = panel.dataset.moved, others = visible(bar).filter(item => item.id !== id);
    const apply = (next: MovableButton[]) => next.forEach((item, index) => panel.style.setProperty(`--order-${item}`, String(index + 2)));
    panel.dataset.moved = 'true';
    const slots = [...others.map(other => moveButton(latest.current, id, other.id, true)), ...(others.length ? [moveButton(latest.current, id, others.at(-1)!.id, false)] : [])].map(next => {
      apply(next);
      const rect = element.getBoundingClientRect();
      return { order: next, center: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } };
    });
    apply(latest.current); panel.dataset.moved = moved;
    return slots;
  }
  /** Keeps the lifted button under the finger, inside its bar. */
  function follow(held: Drag) {
    const { element, bar, grab, finger, shift } = held, rect = element.getBoundingClientRect(), limits = bar.getBoundingClientRect();
    const keep = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
    held.shift = { x: keep(finger.x - grab.x, limits.left, limits.right - rect.width) - (rect.x - shift.x), y: keep(finger.y - grab.y, limits.top, limits.bottom - rect.height) - (rect.y - shift.y) };
    element.style.transform = `translate(${held.shift.x}px,${held.shift.y}px)`;
  }
  useLayoutEffect(() => {
    const previous = before.current; before.current = undefined;
    if (!previous) return;
    for (const element of elements()) {
      if (element === drag.current?.element) { follow(drag.current); continue; }
      for (const animation of element.getAnimations()) if (animation.id === 'button-slide') animation.cancel();
      const from = previous.get(element), to = element.getBoundingClientRect();
      if (from?.width && to.width) slide(element, from.x - to.x, from.y - to.y);
    }
  }, [order.join()]);
  function begin(id: MovableButton, pointer: number, finger: Point) {
    const element = root.current?.querySelector<HTMLElement>(selectors[id]), bar = element && barOf(element);
    if (!element || !bar) return;
    for (const item of elements()) for (const animation of item.getAnimations()) if (animation.id === 'button-slide') animation.finish();
    const rect = element.getBoundingClientRect();
    drag.current = { pointer, id, from: latest.current.join(), element, bar, finger, shift: { x: 0, y: 0 }, grab: { x: finger.x - rect.x, y: finger.y - rect.y }, slots: measure(id, element, bar) };
    setDragging(id); pulse(12);
    try { root.current?.setPointerCapture(pointer); } catch { /* The pointer was just released. */ }
  }
  const start = useStableCallback(() => { if (blocked) return false; onStart(); setError(''); setMoving(true); return true; });
  const [hold] = useState(() => new LongPress(() => {
    const press = pressed.current;
    if (press && start()) begin(press.id, press.pointer, press.at);
  }, 450));
  function stop() { hold.cancel(); if (drag.current) drag.current.element.style.transform = ''; drag.current = undefined; setDragging(undefined); setMoving(false); }
  // Chat can open by itself after a review; its buttons have their own order.
  useEffect(() => { stop(); setDraft(undefined); return () => hold.cancel(); }, [view]);
  // A touch drag would otherwise scroll and take the pointer away.
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const keep = (event: TouchEvent) => { if (drag.current && event.cancelable) event.preventDefault(); };
    element.addEventListener('touchmove', keep, { passive: false });
    return () => element.removeEventListener('touchmove', keep);
  }, [root]);
  function drop(pointer: number, cancelled = false) {
    hold.end(pointer);
    if (drag.current?.pointer !== pointer) return;
    const { from, element, shift } = drag.current;
    remember(); drag.current = undefined; setDragging(undefined);
    element.style.transform = '';
    // Drop into place, unless the order is about to change back and slides it there.
    if (!cancelled || latest.current.join() === from) { before.current = undefined; slide(element, shift.x, shift.y); }
    if (cancelled) { if (!saving.current) setDraft(undefined); }
    else if (latest.current.join() !== from) void save(latest.current);
  }

  const handlers: HTMLAttributes<HTMLDivElement> = {
    onPointerDownCapture(event) {
      if (!event.isPrimary || event.button !== 0) return;
      if (!moving) {
        const id = buttonOf(event.target);
        if (!id || blocked) return;
        pressed.current = { pointer: event.pointerId, id, at: { x: event.clientX, y: event.clientY } };
        hold.start(event.pointerId, event.clientX, event.clientY);
        return;
      }
      // Buttons ignore the pointer while moving, so the bar receives it.
      const bar = event.target instanceof Element && barOf(event.target);
      const near = 8, hit = bar && visible(bar).find(({ rect }) => event.clientX >= rect.left - near && event.clientX <= rect.right + near && event.clientY >= rect.top - near && event.clientY <= rect.bottom + near);
      if (hit && !drag.current) { event.preventDefault(); begin(hit.id, event.pointerId, { x: event.clientX, y: event.clientY }); }
    },
    onPointerMoveCapture(event) {
      hold.move(event.pointerId, event.clientX, event.clientY);
      const held = drag.current;
      if (held?.pointer !== event.pointerId) return;
      held.finger = { x: event.clientX, y: event.clientY };
      follow(held);
      const rect = held.element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      const distance = (slot: Drag['slots'][number]) => Math.hypot(slot.center.x - x, slot.center.y - y);
      const current = held.slots.find(slot => slot.order.join() === latest.current.join());
      const nearest = held.slots.reduce((best, slot) => distance(slot) < distance(best) ? slot : best, current ?? held.slots[0]!);
      // A few pixels of slack stop a resting finger from switching back and forth.
      if (!nearest || nearest === current || current && distance(nearest) > distance(current) - 6) return;
      remember(); latest.current = nearest.order; setDraft(nearest.order); pulse();
    },
    onPointerUpCapture: event => drop(event.pointerId),
    onPointerCancelCapture: event => drop(event.pointerId, true),
    onClickCapture(event) {
      if (hold.consumeClick() || moving && buttonOf(event.target)) { event.preventDefault(); event.stopPropagation(); }
    },
    onContextMenuCapture(event) {
      const id = buttonOf(event.target);
      // Auto-approve has its own menu. A touch hold also opens menus on some phones.
      if (!id || !moving && !hold.active && id === 'approve') return;
      event.preventDefault(); event.stopPropagation();
      if (!moving && !hold.active) start();
    },
    onKeyDownCapture(event) {
      // A drag that never became a click must not swallow a later keyboard press.
      if (!moving) { hold.consumeClick(); return; }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop(); return; }
      const id = buttonOf(event.target), bar = event.target instanceof Element && barOf(event.target);
      if (!id || !bar || event.key === 'Tab') return;
      event.preventDefault(); event.stopPropagation();
      const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      const shown = visible(bar), neighbor = step ? shown[shown.findIndex(item => item.id === id) + step] : undefined;
      if (neighbor) void save(moveButton(latest.current, id, neighbor.id, step < 0));
    },
  };
  const style = Object.fromEntries(order.map((id, index) => [`--order-${id}`, index + 2])) as CSSProperties;
  return {
    props: { ...handlers, 'data-moved': !!(draft ?? saved?.[view]), 'data-moving': moving, 'data-dragging': dragging }, style,
    bar: moving && <div className="button-moving"><div role="group" aria-label="Move buttons">
      <span role="status">{error || 'Drag a button to move it.'}</span>
      {(draft || saved?.[view]) && <button type="button" onClick={() => void save(buttonOrder(undefined, view))}>Reset</button>}
      <button type="button" className="button-moving-done" onClick={stop}>Done</button>
    </div></div>,
  };
}
