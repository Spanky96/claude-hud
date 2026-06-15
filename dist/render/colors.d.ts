import type { HudColorOverrides } from '../config.js';
export declare const RESET = "\u001B[0m";
export declare function green(text: string): string;
export declare function yellow(text: string): string;
export declare function red(text: string): string;
export declare function cyan(text: string): string;
export declare function magenta(text: string): string;
export declare function dim(text: string): string;
export declare function claudeOrange(text: string): string;
export declare function model(text: string, colors?: Partial<HudColorOverrides>): string;
export declare function project(text: string, colors?: Partial<HudColorOverrides>): string;
export declare function git(text: string, colors?: Partial<HudColorOverrides>): string;
export declare function gitBranch(text: string, colors?: Partial<HudColorOverrides>): string;
export declare function label(text: string, colors?: Partial<HudColorOverrides>): string;
export declare function custom(text: string, colors?: Partial<HudColorOverrides>): string;
export declare function warning(text: string, colors?: Partial<HudColorOverrides>): string;
export declare function critical(text: string, colors?: Partial<HudColorOverrides>): string;
export interface ContextThresholds {
    warning?: number;
    critical?: number;
}
export declare function getContextColor(percent: number, colors?: Partial<HudColorOverrides>, thresholds?: ContextThresholds): string;
export declare function getQuotaColor(percent: number, colors?: Partial<HudColorOverrides>): string;
export declare function quotaBar(percent: number, width?: number, colors?: Partial<HudColorOverrides>): string;
export declare function coloredBar(percent: number, width?: number, colors?: Partial<HudColorOverrides>, thresholds?: ContextThresholds): string;
export declare const WATERLINE_TRIANGLE = "\u25B2";
export declare const WATERLINE_TRIANGLE_ANSI = "\u001B[1;35m";
/**
 * The "expected" usage percent based on how much of the window has elapsed —
 * i.e. a steady-burn pace. If the 5h window has 1h left, the waterline is 80%.
 * Returns null when resetAt is missing, invalid, or outside the window.
 */
export declare function computeWaterlinePercent(resetAt: Date | null, windowMs: number, now?: number): number | null;
/**
 * Usage color driven by actual usage vs the time-based waterline:
 *   - below waterline        → usage (blue): burning slower than time, comfortable
 *   - ≥ waterline, small     → warning (yellow): burning faster than time
 *   - ≥ waterline AND (overshoot ≥ 20pt OR absolute ≥ 90) → critical (red)
 * Falls back to absolute getQuotaColor when no waterline is available.
 */
export declare function getUsageColor(percent: number, waterline: number | null, colors?: Partial<HudColorOverrides>): string;
/**
 * Usage progress bar with an optional waterline marker at the steady-burn
 * position, so the eye sees "where usage should be now" vs where it is.
 * Marker takes precedence over the filled/empty cell at its column. Falls back
 * to a plain quotaBar when there is no waterline.
 */
export declare function quotaBarWithWaterline(percent: number, waterline: number | null, width?: number, colors?: Partial<HudColorOverrides>): string;
//# sourceMappingURL=colors.d.ts.map