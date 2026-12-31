import type { Terminal } from '@xterm/xterm';

/** xterm 5 ignores touch scrolling when the application enables mouse reporting.
 * Use its wheel handler for application screens and its public history API otherwise.
 * A swipe never focuses the terminal or synthesizes a mouse click.
 */
export function attachTerminalTouchScroll(terminal: Terminal, canSend: () => boolean, onSelect?: () => void): () => void {
  const element = terminal.element!;
  type Gesture = { id: number; x: number; y: number; previousY: number; remainder: number; scrolling: boolean; selecting?: boolean; mode: string };
  let gesture: Gesture | undefined;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  const clearHold = () => { clearTimeout(holdTimer); holdTimer = undefined; };
  const mode = () => `${terminal.buffer.active.type}:${terminal.modes.mouseTrackingMode}`;
  const cancel = () => { clearHold(); gesture = undefined; };
  const start = (event: TouchEvent) => {
    cancel();
    // Keep xterm's own touch handler from competing, including during a pinch.
    // Propagation and browser defaults are separate: zoom and taps remain native.
    event.stopPropagation();
    if (event.touches.length !== 1) return;
    const touch = event.touches[0]!;
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, previousY: touch.clientY, remainder: 0, scrolling: false, mode: mode() };
    if (onSelect) holdTimer = setTimeout(() => {
      holdTimer = undefined;
      if (!gesture || gesture.scrolling || gesture.mode !== mode()) return;
      gesture.selecting = true; onSelect();
    }, 550);
  };
  const move = (event: TouchEvent) => {
    event.stopPropagation();
    if (event.touches.length !== 1) { cancel(); return; }
    const current = gesture;
    if (!current) return;
    if (current.selecting) { if (event.cancelable) event.preventDefault(); return; }
    const touch = Array.from(event.touches).find(item => item.identifier === current.id);
    if (!touch || current.mode !== mode()) { cancel(); return; }
    const dx = touch.clientX - current.x, dy = touch.clientY - current.y;
    if (!current.scrolling) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      clearHold();
      if (Math.abs(dx) >= Math.abs(dy)) { cancel(); return; }
      current.scrolling = true;
    }
    if (event.cancelable) event.preventDefault();
    const bounds = element.querySelector('.xterm-screen')?.getBoundingClientRect();
    if (!bounds?.height || !terminal.rows) { cancel(); return; }
    const rowHeight = bounds.height / terminal.rows;
    current.remainder += current.previousY - touch.clientY;
    current.previousY = touch.clientY;
    const lines = Math.trunc(current.remainder / rowHeight);
    current.remainder -= lines * rowHeight;
    if (!lines) return;
    if (terminal.modes.mouseTrackingMode === 'none' && terminal.buffer.active.type === 'normal') {
      terminal.scrollLines(lines);
      return;
    }
    // Keep application scroll reports on the same input/control path as real wheels.
    if (!canSend()) { cancel(); return; }
    const clientX = Math.max(bounds.left + 1, Math.min(bounds.right - 1, touch.clientX));
    const clientY = Math.max(bounds.top + 1, Math.min(bounds.bottom - 1, touch.clientY));
    // xterm emits one mouse wheel report per event, regardless of its magnitude.
    for (let index = 0; index < Math.min(Math.abs(lines), terminal.rows); index++) {
      element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true,
        deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: Math.sign(lines), clientX, clientY }));
    }
  };
  const end = (event: TouchEvent) => {
    if ((gesture?.scrolling || gesture?.selecting) && event.cancelable) event.preventDefault();
    cancel();
  };
  const hide = () => { if (document.hidden) cancel(); };
  const context = (event: MouseEvent) => { if (gesture && onSelect) event.preventDefault(); };
  element.addEventListener('touchstart', start, { capture: true, passive: true });
  element.addEventListener('touchmove', move, { capture: true, passive: false });
  element.addEventListener('touchend', end, { capture: true, passive: false });
  element.addEventListener('touchcancel', cancel, true);
  element.addEventListener('contextmenu', context, true);
  window.addEventListener('blur', cancel);
  document.addEventListener('visibilitychange', hide);
  return () => {
    cancel();
    element.removeEventListener('touchstart', start, true);
    element.removeEventListener('touchmove', move, true);
    element.removeEventListener('touchend', end, true);
    element.removeEventListener('touchcancel', cancel, true);
    element.removeEventListener('contextmenu', context, true);
    window.removeEventListener('blur', cancel);
    document.removeEventListener('visibilitychange', hide);
  };
}
