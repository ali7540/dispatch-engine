// Min-heap of timed events for the discrete-event simulation. Ties are broken by insertion order,
// so the same inputs always produce the same event order (determinism, FR-SIM-3).

export interface Timed {
  t: number; // simulated epoch ms
}

interface Entry<E> {
  t: number;
  seq: number;
  event: E;
}

export class EventQueue<E extends Timed> {
  private heap: Entry<E>[] = [];
  private seq = 0;

  get size(): number {
    return this.heap.length;
  }

  push(event: E): void {
    this.heap.push({ t: event.t, seq: this.seq++, event });
    this.up(this.heap.length - 1);
  }

  pop(): E | undefined {
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length > 0 && last) {
      this.heap[0] = last;
      this.down(0);
    }
    return top?.event;
  }

  peekTime(): number | undefined {
    return this.heap[0]?.t;
  }

  private less(a: Entry<E>, b: Entry<E>): boolean {
    return a.t < b.t || (a.t === b.t && a.seq < b.seq);
  }

  private up(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(this.heap[i]!, this.heap[p]!)) break;
      [this.heap[i], this.heap[p]] = [this.heap[p]!, this.heap[i]!];
      i = p;
    }
  }

  private down(i: number): void {
    const n = this.heap.length;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.less(this.heap[l]!, this.heap[m]!)) m = l;
      if (r < n && this.less(this.heap[r]!, this.heap[m]!)) m = r;
      if (m === i) return;
      [this.heap[i], this.heap[m]] = [this.heap[m]!, this.heap[i]!];
      i = m;
    }
  }
}
