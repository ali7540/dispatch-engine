// Pure helpers for the demand heatmap (T32): a single-hue sequential scale (light → dark = less → more demand).
// One hue because the job is magnitude (dataviz rule: sequential = one hue, light→dark).
const RAMP = ['#fff7ed', '#ffedd5', '#fed7aa', '#fdba74', '#fb923c', '#f97316', '#ea580c', '#c2410c'];

/** Colour for `value` on a 0..max scale. Zero demand stays the lightest step. */
export function demandColor(value: number, max: number): string {
  if (max <= 0 || value <= 0) return RAMP[0]!;
  const i = Math.min(RAMP.length - 1, Math.max(1, Math.ceil((value / max) * (RAMP.length - 1))));
  return RAMP[i]!;
}

export const DEMAND_RAMP = RAMP;
