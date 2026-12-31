/** Pointer gesture only: movement/scrolling cancels, and a held press never becomes a normal click. */
export class LongPress {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pointer: { id: number; x: number; y: number } | undefined;
  private suppressClick = false;
  private readonly activate: () => void;
  private readonly delay: number;
  constructor(activate: () => void, delay = 600) { this.activate = activate; this.delay = delay; }
  get active() { return this.pointer !== undefined; }
  start(id: number, x: number, y: number) {
    this.cancel(); this.suppressClick = false; this.pointer = { id, x, y };
    this.timer = setTimeout(() => {
      this.timer = undefined; this.suppressClick = true; this.activate();
    }, this.delay);
  }
  move(id: number, x: number, y: number) {
    if (this.pointer?.id === id && Math.hypot(x - this.pointer.x, y - this.pointer.y) > 10) {
      this.suppressClick = true; this.cancel();
    }
  }
  end(id: number) { if (this.pointer?.id === id) this.cancel(); }
  cancel() { clearTimeout(this.timer); this.timer = undefined; this.pointer = undefined; }
  consumeClick() { const suppressed = this.suppressClick; this.suppressClick = false; return suppressed; }
}
