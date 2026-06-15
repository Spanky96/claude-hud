import type { HudColorName, HudColorValue, HudColorOverrides } from '../config.js';

export const RESET = '\x1b[0m';

const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const MAGENTA = '\x1b[35m';
const CYAN = '\x1b[36m';
const BRIGHT_BLUE = '\x1b[94m';
const BRIGHT_MAGENTA = '\x1b[95m';
const CLAUDE_ORANGE = '\x1b[38;5;208m';

const ANSI_BY_NAME: Record<HudColorName, string> = {
  dim: DIM,
  red: RED,
  green: GREEN,
  yellow: YELLOW,
  magenta: MAGENTA,
  cyan: CYAN,
  brightBlue: BRIGHT_BLUE,
  brightMagenta: BRIGHT_MAGENTA,
};

/** Convert a hex color string (#rrggbb) to a truecolor ANSI escape sequence. */
function hexToAnsi(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `\x1b[38;2;${r};${g};${b}m`;
}

/**
 * Resolve a color value to an ANSI escape sequence.
 * Accepts named presets, 256-color indices (0-255), or hex strings (#rrggbb).
 */
function resolveAnsi(value: HudColorValue | undefined, fallback: string): string {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value === 'number') {
    return `\x1b[38;5;${value}m`;
  }
  if (typeof value === 'string' && value.startsWith('#') && value.length === 7) {
    return hexToAnsi(value);
  }
  return ANSI_BY_NAME[value as HudColorName] ?? fallback;
}

function colorize(text: string, color: string): string {
  return `${color}${text}${RESET}`;
}

function withOverride(text: string, value: HudColorValue | undefined, fallback: string): string {
  return colorize(text, resolveAnsi(value, fallback));
}

export function green(text: string): string {
  return colorize(text, GREEN);
}

export function yellow(text: string): string {
  return colorize(text, YELLOW);
}

export function red(text: string): string {
  return colorize(text, RED);
}

export function cyan(text: string): string {
  return colorize(text, CYAN);
}

export function magenta(text: string): string {
  return colorize(text, MAGENTA);
}

export function dim(text: string): string {
  return colorize(text, DIM);
}

export function claudeOrange(text: string): string {
  return colorize(text, CLAUDE_ORANGE);
}

export function model(text: string, colors?: Partial<HudColorOverrides>): string {
  return withOverride(text, colors?.model, CYAN);
}

export function project(text: string, colors?: Partial<HudColorOverrides>): string {
  return withOverride(text, colors?.project, YELLOW);
}

export function git(text: string, colors?: Partial<HudColorOverrides>): string {
  return withOverride(text, colors?.git, MAGENTA);
}

export function gitBranch(text: string, colors?: Partial<HudColorOverrides>): string {
  return withOverride(text, colors?.gitBranch, CYAN);
}

export function label(text: string, colors?: Partial<HudColorOverrides>): string {
  return withOverride(text, colors?.label, DIM);
}

export function custom(text: string, colors?: Partial<HudColorOverrides>): string {
  return withOverride(text, colors?.custom, CLAUDE_ORANGE);
}

export function warning(text: string, colors?: Partial<HudColorOverrides>): string {
  return colorize(text, resolveAnsi(colors?.warning, YELLOW));
}

export function critical(text: string, colors?: Partial<HudColorOverrides>): string {
  return colorize(text, resolveAnsi(colors?.critical, RED));
}

export interface ContextThresholds {
  warning?: number;
  critical?: number;
}

export function getContextColor(
  percent: number,
  colors?: Partial<HudColorOverrides>,
  thresholds?: ContextThresholds,
): string {
  const critical = thresholds?.critical ?? 85;
  const warning = thresholds?.warning ?? 70;
  if (percent >= critical) return resolveAnsi(colors?.critical, RED);
  if (percent >= warning) return resolveAnsi(colors?.warning, YELLOW);
  return resolveAnsi(colors?.context, GREEN);
}

export function getQuotaColor(percent: number, colors?: Partial<HudColorOverrides>): string {
  if (percent >= 90) return resolveAnsi(colors?.critical, RED);
  if (percent >= 75) return resolveAnsi(colors?.usageWarning, BRIGHT_MAGENTA);
  return resolveAnsi(colors?.usage, BRIGHT_BLUE);
}

export function quotaBar(percent: number, width: number = 10, colors?: Partial<HudColorOverrides>): string {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round((safePercent / 100) * safeWidth);
  const empty = safeWidth - filled;
  const color = getQuotaColor(safePercent, colors);
  const filledChar = colors?.barFilled ?? '█';
  const emptyChar = colors?.barEmpty ?? '░';
  return `${color}${filledChar.repeat(filled)}${DIM}${emptyChar.repeat(empty)}${RESET}`;
}

export function coloredBar(
  percent: number,
  width: number = 10,
  colors?: Partial<HudColorOverrides>,
  thresholds?: ContextThresholds,
): string {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round((safePercent / 100) * safeWidth);
  const empty = safeWidth - filled;
  const color = getContextColor(safePercent, colors, thresholds);
  const filledChar = colors?.barFilled ?? '█';
  const emptyChar = colors?.barEmpty ?? '░';
  return `${color}${filledChar.repeat(filled)}${DIM}${emptyChar.repeat(empty)}${RESET}`;
}

// Waterline indicator — a solid triangle rendered on the line BELOW the bar,
// pointing up at the steady-burn position. Drawn outside the bar cells so it
// never hits the per-cell gap that bar-internal markers do. Bold magenta stays
// legible on both light and dark themes.
export const WATERLINE_TRIANGLE = '▲';
export const WATERLINE_TRIANGLE_ANSI = '\x1b[1;35m';

/**
 * The "expected" usage percent based on how much of the window has elapsed —
 * i.e. a steady-burn pace. If the 5h window has 1h left, the waterline is 80%.
 * Returns null when resetAt is missing, invalid, or outside the window.
 */
export function computeWaterlinePercent(
  resetAt: Date | null,
  windowMs: number,
  now: number = Date.now(),
): number | null {
  if (!resetAt || !Number.isFinite(windowMs) || windowMs <= 0) return null;
  const resetMs = resetAt.getTime();
  if (!Number.isFinite(resetMs)) return null;
  const remainingMs = resetMs - now;
  if (remainingMs <= 0 || remainingMs >= windowMs) return null;
  const elapsedMs = windowMs - remainingMs;
  return Math.min(100, Math.max(0, (elapsedMs / windowMs) * 100));
}

/**
 * Usage color driven by actual usage vs the time-based waterline:
 *   - below waterline        → usage (blue): burning slower than time, comfortable
 *   - ≥ waterline, small     → warning (yellow): burning faster than time
 *   - ≥ waterline AND (overshoot ≥ 20pt OR absolute ≥ 90) → critical (red)
 * Falls back to absolute getQuotaColor when no waterline is available.
 */
export function getUsageColor(
  percent: number,
  waterline: number | null,
  colors?: Partial<HudColorOverrides>,
): string {
  if (waterline === null || !Number.isFinite(waterline)) {
    return getQuotaColor(percent, colors);
  }
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  if (safePercent >= waterline) {
    if (safePercent - waterline >= 20 || safePercent >= 90) {
      return resolveAnsi(colors?.critical, RED);
    }
    return resolveAnsi(colors?.warning, YELLOW);
  }
  return resolveAnsi(colors?.usage, BRIGHT_BLUE);
}

/**
 * Usage progress bar with an optional waterline marker at the steady-burn
 * position, so the eye sees "where usage should be now" vs where it is.
 * Marker takes precedence over the filled/empty cell at its column. Falls back
 * to a plain quotaBar when there is no waterline.
 */
export function quotaBarWithWaterline(
  percent: number,
  waterline: number | null,
  width: number = 10,
  colors?: Partial<HudColorOverrides>,
): string {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filledChar = colors?.barFilled ?? '█';
  const emptyChar = colors?.barEmpty ?? '░';
  // Bar fill is tinted by actual usage vs the time waterline (blue/yellow/red).
  // The waterline *position* is marked by a triangle on the line below the bar.
  const color = getUsageColor(safePercent, waterline, colors);
  const filled = Math.round((safePercent / 100) * safeWidth);
  const empty = safeWidth - filled;
  return `${color}${filledChar.repeat(filled)}${DIM}${emptyChar.repeat(empty)}${RESET}`;
}
