// A short two-tone chime for new orders, made with Web Audio (no sound file to ship).
// Browsers only allow sound after the user has interacted with the page; failures are ignored on purpose.
let ctx: AudioContext | null = null;

export function playChime(): void {
  try {
    const Ctor = globalThis.AudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    const start = ctx.currentTime;
    for (const [i, freq] of [880, 1320].entries()) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.15, start + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.001, start + i * 0.18 + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start + i * 0.18);
      osc.stop(start + i * 0.18 + 0.17);
    }
  } catch {
    // Autoplay blocked or no audio device: the on-screen badge still shows the new order.
  }
}
