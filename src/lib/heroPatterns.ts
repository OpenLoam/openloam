/**
 * Generated SVG background patterns for hero sections.
 *
 * Pure, deterministic functions (fixed seeds ⇒ no randomness at runtime).
 * Returns URL-encoded `data:image/svg+xml,...` URIs meant to be used
 * in CSS `background`. Keep each SVG small (< 6 kB).
 */

/** Deterministic pseudo-noise via summed sine harmonics with fixed phases. */
function seededPhases(seed: number, count: number): number[] {
  // Simple LCG — deterministic, no dependence on Math.random.
  let state = (seed * 9301 + 49297) % 233280;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    state = (state * 9301 + 49297) % 233280;
    out.push((state / 233280) * Math.PI * 2);
  }
  return out;
}

function contourPath(cx: number, cy: number, baseR: number, wobble: number, seed: number, points = 64): string {
  const phases = seededPhases(seed, 4);
  const freqs = [2, 3, 5, 7];
  const amps = [wobble * 0.5, wobble * 0.3, wobble * 0.15, wobble * 0.1];
  const pts: string[] = [];
  for (let i = 0; i < points; i++) {
    const t = (i / points) * Math.PI * 2;
    let r = baseR;
    for (let k = 0; k < freqs.length; k++) r += amps[k] * Math.sin(freqs[k] * t + phases[k]);
    const x = cx + r * Math.cos(t);
    const y = cy + r * 0.62 * Math.sin(t);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `M ${pts.join(' L ')} Z`;
}

function wavePath(yBase: number, amp: number, freq: number, phase: number, w = 900, steps = 60): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = (w * i) / steps;
    const y = yBase + amp * Math.sin(freq * (x / w) * Math.PI * 2 + phase);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `M ${pts.join(' L ')}`;
}

/** Encodes an SVG string as a data URI (URL encoding, more compact than base64 for SVG). */
function svgToDataUri(svg: string): string {
  const encoded = svg
    .replace(/\n/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/%/g, '%25')
    .replace(/#/g, '%23')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
    .replace(/"/g, "'")
    .replace(/&/g, '%26');
  return `data:image/svg+xml,${encoded}`;
}

/** Concentric contour lines (terrain map). `strokeColor` should be a valid CSS colour value. */
export function contoursSvg(strokeColor: string): string {
  const cx = 620;
  const cy = 260;
  const radii = [60, 110, 165, 225, 290, 360];
  const paths = radii
    .map((r, i) => {
      const d = contourPath(cx, cy, r, r * 0.22, i * 7 + 3);
      const opacity = (0.55 - i * 0.06).toFixed(2);
      return `<path d="${d}" fill="none" stroke="${strokeColor}" stroke-width="1.4" opacity="${opacity}"/>`;
    })
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600">${paths}</svg>`;
  return svgToDataUri(svg);
}

/** Height of the horizon band in px. At most a hero's smallest bottom padding (40px), so the lines never run through its text. */
export const HORIZON_HEIGHT = 40;

/**
 * Soft horizon lines (dawn by the water). The picture is stretched to the width of the
 * hero (`preserveAspectRatio="none"`), but the lines keep their thickness.
 */
export function horizonSvg(strokeColor: string): string {
  const specs: Array<[number, number, number, number, number, number]> = [
    // yBase, amp, freq, phase, opacity, strokeWidth
    [10, 7, 1.3, 0.0, 0.9, 1.6],
    [23, 5, 1.6, 1.1, 0.45, 1.1],
    [34, 3.5, 2.1, 2.4, 0.25, 1.0],
  ];
  const paths = specs
    .map(([y, amp, freq, phase, opacity, sw]) => {
      const d = wavePath(y, amp, freq, phase);
      return `<path d="${d}" fill="none" stroke="${strokeColor}" stroke-width="${sw}" opacity="${opacity}" vector-effect="non-scaling-stroke"/>`;
    })
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 ${HORIZON_HEIGHT}" preserveAspectRatio="none">${paths}</svg>`;
  return svgToDataUri(svg);
}
