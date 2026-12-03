export interface WheelSlicePaletteItem {
  fill: string;
  text: string;
}

const WHEEL_SLICE_PALETTE: WheelSlicePaletteItem[] = [
  { fill: '#121A30', text: '#F5F2EB' }, // Koyu Lacivert
  { fill: '#2D2111', text: '#F8E6AC' }, // Koyu Altın Bronz
  { fill: '#182440', text: '#F5F2EB' }, // Gece Laciverti
  { fill: '#12141C', text: '#EFECE6' }, // Obsidyen Siyah
  { fill: '#3A2912', text: '#FAF0CA' }, // Eskitme Altın
  { fill: '#2C151D', text: '#F5F2EB' }, // Koyu Yakut
];

/**
 * Generates a uniform random float in [0, 1) using crypto.getRandomValues when available.
 */
export function secureRandomUnitFloat(): number {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    cryptoApi.getRandomValues(arr);
    return arr[0]! / 0x1_0000_0000;
  }
  return Math.random();
}

/**
 * Picks an unbiased uniform random integer in [0, count - 1] with exact 1/count probability.
 * Uses rejection sampling over 32-bit unsigned integers to eliminate modulo bias.
 */
export function pickUniformRandomIndex(count: number): number {
  if (!Number.isInteger(count) || count <= 1) return 0;

  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    const maxUnbiased = Math.floor(0x1_0000_0000 / count) * count;
    while (true) {
      cryptoApi.getRandomValues(arr);
      const val = arr[0]!;
      if (val < maxUnbiased) {
        return val % count;
      }
    }
  }

  return Math.floor(Math.random() * count);
}

export function getWheelSlicePalette(index: number, total: number): WheelSlicePaletteItem {
  const paletteLen = WHEEL_SLICE_PALETTE.length;
  let colorIndex = ((index % paletteLen) + paletteLen) % paletteLen;
  // Ensure last slice never matches first slice color (index 0)
  if (total > 1 && index === total - 1 && colorIndex === 0) {
    colorIndex = 2;
  }
  return WHEEL_SLICE_PALETTE[colorIndex]!;
}

export interface SliceGeometry {
  sliceAngle: number;
  startAngle: number;
  endAngle: number;
  centerAngle: number;
}

/**
 * Angles are measured clockwise in degrees where 0° is 12 o'clock (top pointer).
 */
export function computeSliceGeometry(index: number, total: number): SliceGeometry {
  const safeTotal = Math.max(1, total);
  const sliceAngle = 360 / safeTotal;
  const startAngle = index * sliceAngle;
  const endAngle = (index + 1) * sliceAngle;
  const centerAngle = (index + 0.5) * sliceAngle;
  return { sliceAngle, startAngle, endAngle, centerAngle };
}

/**
 * Computes the next cumulative clockwise CSS rotation (in degrees) starting from `currentRotation`
 * so that `winnerIndex` lands cleanly under the top 12-o'clock pointer.
 */
export function computeTargetSpinRotation(
  currentRotation: number,
  winnerIndex: number,
  total: number,
  jitterUnitFloat: number = secureRandomUnitFloat()
): number {
  const safeTotal = Math.max(1, total);
  const clampedWinner = Math.max(0, Math.min(safeTotal - 1, winnerIndex));
  const { sliceAngle, centerAngle } = computeSliceGeometry(clampedWinner, safeTotal);

  // Keep landing point safely away from slice borders (±22% of slice width)
  const clampedUnit = Math.max(0, Math.min(0.999999, jitterUnitFloat));
  const jitterDeg = (clampedUnit * 2 - 1) * 0.22 * sliceAngle;
  const landingAngleOnWheel = centerAngle + jitterDeg;

  const desiredMod = (((360 - landingAngleOnWheel) % 360) + 360) % 360;
  const currentMod = (((currentRotation % 360) + 360) % 360);
  const deltaMod = (desiredMod - currentMod + 360) % 360;

  const extraFullTurns = 6 + pickUniformRandomIndex(3); // 6, 7, or 8 full rotations
  return currentRotation + extraFullTurns * 360 + deltaMod;
}

/**
 * Resolves which slice index is currently directly under the top 12-o'clock pointer (0°)
 * for any clockwise rotation angle `rotationDeg`.
 */
export function resolveSliceAtPointer(rotationDeg: number, total: number): number {
  if (total <= 1) return 0;
  const normalizedRot = (((rotationDeg % 360) + 360) % 360);
  const wheelAngleAtTop = (((360 - normalizedRot) % 360) + 360) % 360;
  const rawIdx = Math.floor((wheelAngleAtTop / 360) * total);
  return ((rawIdx % total) + total) % total;
}

/**
 * Converts clockwise degree (0° = 12 o'clock) into SVG cartesian coordinate.
 */
export function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + radius * Math.sin(rad),
    y: cy - radius * Math.cos(rad),
  };
}

/**
 * Builds an SVG wedge path from `startDeg` to `endDeg` clockwise around (cx, cy).
 */
export function buildSlicePath(
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number
): string {
  const start = polarToCartesian(cx, cy, radius, startDeg);
  const end = polarToCartesian(cx, cy, radius, endDeg);
  const largeArcFlag = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x.toFixed(3)} ${start.y.toFixed(3)} A ${radius} ${radius} 0 ${largeArcFlag} 1 ${end.x.toFixed(3)} ${end.y.toFixed(3)} Z`;
}

export function formatWheelLabel(name: string, total: number): {
  text: string;
  fontSize: number;
  maxWidth: number;
} {
  const clean = name.trim();
  const safeTotal = Math.max(1, total);

  // Mid-radius chord width around r = 172 in a 600x600 SVG viewBox
  const chord = safeTotal === 1 ? 220 : 2 * 172 * Math.sin(Math.PI / safeTotal);
  const fontSize =
    safeTotal <= 6
      ? 15
      : safeTotal <= 10
        ? 13.5
        : safeTotal <= 14
          ? 12
          : Math.max(6, Math.min(11.5, Number((chord * 0.44).toFixed(2))));

  const maxChars =
    safeTotal <= 8
      ? 18
      : safeTotal <= 16
        ? 16
        : safeTotal <= 28
          ? 15
          : safeTotal <= 44
            ? 14
            : 12;

  const text = clean.length > maxChars ? `${clean.slice(0, maxChars - 1).trimEnd()}…` : clean;
  return {
    text,
    fontSize,
    maxWidth: safeTotal <= 6 ? 150 : 172,
  };
}
