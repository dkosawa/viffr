// Displacements are CSS pixels. Use the recent stroke rather than the time
// since touch-down so a flick after a pause still carries momentum.
export class CardStroke {
  private samples: { dx: number; time: number }[];
  constructor(time: number) { this.samples = [{ dx: 0, time }]; }

  move(dx: number, time: number) {
    this.samples.push({ dx, time });
    while (this.samples.length > 2 && this.samples[0]!.time < time - 100) this.samples.shift();
  }

  landing(time: number, origin: number, position: number, singleStep: boolean, reduced: boolean) {
    const first = this.samples[0]!, last = this.samples.at(-1)!;
    const travel = first.dx - last.dx;
    const speed = travel / Math.max(16, time - first.time);
    const flick = !reduced && time - last.time < 100 && Math.abs(travel) >= 42 && Math.abs(speed) > .45;
    if (flick) {
      const glide = Math.sign(speed) * Math.min(4, (Math.abs(speed) - .35) * 1.5);
      const target = Math.round(position + glide);
      if (target !== origin) return target;
    }
    if (singleStep && Math.abs(last.dx) >= 24 && Math.abs(position - origin) < 1) return origin - Math.sign(last.dx);
    return Math.round(position);
  }
}

// Ease to a whole card. Faster throws cover more ground and take longer to settle.
export function coast(from: number, target: number, elapsed: number) {
  const duration = Math.min(1000, 140 + Math.abs(target - from) * 200);
  const progress = Math.min(1, Math.max(0, elapsed / duration));
  return target + (from - target) * (1 - progress) ** 3;
}
