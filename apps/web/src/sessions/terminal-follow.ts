/** The parts of an xterm terminal needed to keep its newest line in view. */
export interface FollowedTerminal {
  buffer: { active: { viewportY: number; baseY: number } };
  scrollToBottom(): void;
}
const GESTURE_MS = 500;

/** xterm reads every scroll of its viewport as the person's. A layout change makes the browser
 * clamp that scroll too, which would leave the console a few rows above its input line. */
export class TerminalFollow {
  private following = true;
  private dragging = false;
  private gestureUntil = -Infinity;
  private readonly terminal: FollowedTerminal;
  private readonly now: () => number;
  constructor(terminal: FollowedTerminal, now: () => number = () => performance.now()) { this.terminal = terminal; this.now = now; }
  gesture = () => { this.gestureUntil = this.now() + GESTURE_MS; };
  hold = (held: boolean) => { this.dragging = held; if (!held) this.gesture(); };
  /** After any scroll, resize or output. */
  settle = () => {
    const { viewportY, baseY } = this.terminal.buffer.active;
    if (viewportY >= baseY) this.following = true;
    else if (this.dragging || this.now() < this.gestureUntil) this.following = false;
    else if (this.following) this.terminal.scrollToBottom();
  };
}
