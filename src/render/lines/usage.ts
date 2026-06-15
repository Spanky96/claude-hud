import type { RenderContext } from "../../types.js";
import { isLimitReached } from "../../types.js";
import type { MessageKey } from "../../i18n/types.js";
import { shouldHideUsage } from "../../stdin.js";
import { critical, label, computeWaterlinePercent, getUsageColor, quotaBarWithWaterline, WATERLINE_TRIANGLE, WATERLINE_TRIANGLE_ANSI, RESET } from "../colors.js";
import { getAdaptiveBarWidth } from "../../utils/terminal.js";
import { t } from "../../i18n/index.js";
import { progressLabel, _plainTextWidth } from "./label-align.js";
import type { TimeFormatMode, UsageValueMode } from "../../config.js";
import { formatResetTime } from "../format-reset-time.js";
import { FIVE_HOUR_WINDOW_MS, SEVEN_DAY_WINDOW_MS } from "../../constants.js";

const ANSI_STRIP_RE = /\x1b\[[0-9;]*m/g;

function visualWidth(str: string): number {
  return _plainTextWidth(str.replace(ANSI_STRIP_RE, ''));
}

/**
 * Build a second line holding one or two solid triangles pointing up at the
 * waterline position(s) of the 5h (and optionally weekly) bar(s). Drawn on
 * its own line below the bar so it never hits the per-cell gap that
 * bar-internal markers do. Returns null when no waterline is available.
 */
function buildWaterlineTriangleLine(opts: {
  tierLabel: string | null | undefined;
  fiveHourPrefix: string;
  fiveHourWaterline: number | null;
  weeklyPrefix: string | null;
  weeklyWaterline: number | null;
  barWidth: number;
}): string | null {
  const { tierLabel, fiveHourPrefix, fiveHourWaterline, weeklyPrefix, weeklyWaterline, barWidth } = opts;
  if (barWidth <= 0) return null;
  const tierWidth = tierLabel ? tierLabel.length + 3 : 0; // "(<label> "

  const cols: number[] = [];
  if (fiveHourWaterline !== null && Number.isFinite(fiveHourWaterline)) {
    const cell = Math.round((Math.min(100, Math.max(0, fiveHourWaterline)) / 100) * barWidth);
    cols.push(tierWidth + visualWidth(fiveHourPrefix) + cell);
  }
  if (weeklyPrefix !== null && weeklyWaterline !== null && Number.isFinite(weeklyWaterline)) {
    const cell = Math.round((Math.min(100, Math.max(0, weeklyWaterline)) / 100) * barWidth);
    cols.push(tierWidth + visualWidth(weeklyPrefix) + cell);
  }
  if (cols.length === 0) return null;

  cols.sort((a, b) => a - b);
  let line = '';
  let pos = 0;
  for (const col of cols) {
    if (col < pos) continue; // overlapping triangles — keep the first
    line += ' '.repeat(col - pos);
    line += `${WATERLINE_TRIANGLE_ANSI}${WATERLINE_TRIANGLE}${RESET}`;
    pos = col + 1;
  }
  return line;
}

function computeUsageLine(
  ctx: RenderContext,
  alignLabels = false,
): string | null {
  const display = ctx.config?.display;
  const colors = ctx.config?.colors;

  if (display?.showUsage === false) {
    return null;
  }

  if (!ctx.usageData) {
    return null;
  }

  if (shouldHideUsage(ctx.stdin)) {
    return null;
  }

  const usageLabel = progressLabel("label.usage", colors, alignLabels);
  const balanceLabel = ctx.usageData.balanceLabel ?? null;
  const hasWindowData = ctx.usageData.fiveHour !== null || ctx.usageData.sevenDay !== null;

  if (balanceLabel && !hasWindowData) {
    return `${usageLabel} ${balanceLabel}`;
  }

  const timeFormat = normalizeTimeFormat(display?.timeFormat);
  const showResetLabel = display?.showResetLabel ?? true;
  const resetsKey = limitResetTimeFormat(timeFormat) === 'absolute' ? "format.resets" : "format.resetsIn";
  const usageCompact = display?.usageCompact ?? false;
  const usageValueMode = display?.usageValue ?? 'percent';

  if (isLimitReached(ctx.usageData)) {
    const limitTimeFormat = limitResetTimeFormat(timeFormat);
    const resetTime =
      ctx.usageData.fiveHour === 100
        ? formatResetTime(ctx.usageData.fiveHourResetAt, limitTimeFormat)
        : formatResetTime(ctx.usageData.sevenDayResetAt, limitTimeFormat);
    if (usageCompact) {
      return appendBalance(critical(`⚠ Limit${resetTime ? ` (${resetTime})` : ""}`, colors), balanceLabel);
    }
    const resetSuffix = resetTime
      ? showResetLabel
        ? ` (${t(resetsKey)} ${resetTime})`
        : ` (${resetTime})`
      : "";
    return appendBalance(`${usageLabel} ${critical(`⚠ ${t("status.limitReached")}${resetSuffix}`, colors)}`, balanceLabel);
  }

  const threshold = display?.usageThreshold ?? 0;
  const fiveHour = ctx.usageData.fiveHour;
  const sevenDay = ctx.usageData.sevenDay;

  const effectiveUsage = Math.max(fiveHour ?? 0, sevenDay ?? 0);
  if (effectiveUsage < threshold) {
    return balanceLabel ? `${usageLabel} ${balanceLabel}` : null;
  }

  const sevenDayThreshold = display?.sevenDayThreshold ?? 80;

  if (usageCompact) {
    const fiveHourPart = fiveHour !== null
      ? formatCompactWindowPart("5h", fiveHour, ctx.usageData.fiveHourResetAt, FIVE_HOUR_WINDOW_MS, timeFormat, colors, usageValueMode)
      : null;
    const sevenDayPart = (sevenDay !== null && (fiveHour === null || sevenDay >= sevenDayThreshold))
      ? formatCompactWindowPart("7d", sevenDay, ctx.usageData.sevenDayResetAt, SEVEN_DAY_WINDOW_MS, timeFormat, colors, usageValueMode)
      : null;

    if (fiveHourPart && sevenDayPart) {
      return appendBalance(`${fiveHourPart} | ${sevenDayPart}`, balanceLabel);
    }
    const compactLine = fiveHourPart ?? sevenDayPart;
    return compactLine ? appendBalance(compactLine, balanceLabel) : null;
  }

  const usageBarEnabled = display?.usageBarEnabled ?? true;
  const barWidth = getAdaptiveBarWidth();

  if (fiveHour === null && sevenDay !== null) {
    const weeklyOnlyPart = formatUsageWindowPart({
      label: t("label.weekly"),
      labelKey: "label.weekly",
      percent: sevenDay,
      resetAt: ctx.usageData.sevenDayResetAt,
      windowMs: SEVEN_DAY_WINDOW_MS,
      colors,
      usageBarEnabled,
      barWidth,
      timeFormat,
      showResetLabel,
      forceLabel: true,
      alignLabels,
      usageValueMode,
    });
    return appendBalance(`${usageLabel} ${weeklyOnlyPart}`, balanceLabel);
  }

  const fiveHourPart = formatUsageWindowPart({
    label: "5h",
    percent: fiveHour,
    resetAt: ctx.usageData.fiveHourResetAt,
    windowMs: FIVE_HOUR_WINDOW_MS,
    colors,
    usageBarEnabled,
    barWidth,
    timeFormat,
    showResetLabel,
    usageValueMode,
  });

  const fiveHourWaterline = computeWaterlinePercent(ctx.usageData.fiveHourResetAt, FIVE_HOUR_WINDOW_MS);
  const showWeekly = sevenDay !== null && sevenDay >= sevenDayThreshold;
  const weeklyWaterline = showWeekly
    ? computeWaterlinePercent(ctx.usageData.sevenDayResetAt, SEVEN_DAY_WINDOW_MS)
    : null;
  const sevenDayPart = showWeekly
    ? formatUsageWindowPart({
        label: t("label.weekly"),
        labelKey: "label.weekly",
        percent: sevenDay,
        resetAt: ctx.usageData.sevenDayResetAt,
        windowMs: SEVEN_DAY_WINDOW_MS,
        colors,
        usageBarEnabled,
        barWidth,
        timeFormat,
        showResetLabel,
        forceLabel: true,
        alignLabels,
        usageValueMode,
      })
    : "";

  const baseLine = showWeekly
    ? appendBalance(`${usageLabel} ${fiveHourPart} | ${sevenDayPart}`, balanceLabel)
    : appendBalance(`${usageLabel} ${fiveHourPart}`, balanceLabel);

  const triangle = buildWaterlineTriangleLine({
    tierLabel: ctx.usageData?.tierLabel,
    fiveHourPrefix: `${usageLabel} `,
    fiveHourWaterline,
    weeklyPrefix: showWeekly ? `${usageLabel} ${fiveHourPart} | ${progressLabel("label.weekly", colors, alignLabels)} ` : null,
    weeklyWaterline,
    barWidth,
  });

  return triangle ? `${baseLine}\n${triangle}` : baseLine;
}

function appendBalance(line: string, balanceLabel: string | null): string {
  return balanceLabel ? `${line} | ${balanceLabel}` : line;
}

function formatCompactWindowPart(
  windowLabel: string,
  percent: number | null,
  resetAt: Date | null,
  windowMs: number,
  timeFormat: TimeFormatMode,
  colors?: RenderContext["config"]["colors"],
  usageValueMode: UsageValueMode = 'percent',
): string {
  const waterline = computeWaterlinePercent(resetAt, windowMs);
  const usageDisplay = formatUsagePercent(percent, colors, usageValueMode, waterline);
  const reset = formatWindowTime(resetAt, windowMs, timeFormat);
  const styledLabel = label(`${windowLabel}:`, colors);
  return reset
    ? `${styledLabel} ${usageDisplay} ${label(`(${reset})`, colors)}`
    : `${styledLabel} ${usageDisplay}`;
}

function formatUsagePercent(
  percent: number | null,
  colors?: RenderContext["config"]["colors"],
  mode: UsageValueMode = 'percent',
  waterline: number | null = null,
): string {
  if (percent === null) {
    return label("--", colors);
  }
  const color = getUsageColor(percent, waterline, colors);
  const displayPercent = mode === 'remaining' ? Math.max(0, 100 - percent) : percent;
  return `${color}${displayPercent}%${RESET}`;
}

function formatUsageWindowPart({
  label: windowLabel,
  labelKey,
  percent,
  resetAt,
  windowMs,
  colors,
  usageBarEnabled,
  barWidth,
  timeFormat = 'relative',
  showResetLabel,
  forceLabel = false,
  alignLabels = false,
  usageValueMode = 'percent',
}: {
  label: string;
  labelKey?: MessageKey;
  percent: number | null;
  resetAt: Date | null;
  windowMs: number;
  colors?: RenderContext["config"]["colors"];
  usageBarEnabled: boolean;
  barWidth: number;
  timeFormat?: TimeFormatMode;
  showResetLabel: boolean;
  forceLabel?: boolean;
  alignLabels?: boolean;
  usageValueMode?: UsageValueMode;
}): string {
  const waterline = computeWaterlinePercent(resetAt, windowMs);
  const usageDisplay = formatUsagePercent(percent, colors, usageValueMode, waterline);
  const reset = formatWindowTime(resetAt, windowMs, timeFormat);
  const styledLabel = labelKey
    ? progressLabel(labelKey, colors, alignLabels)
    : label(windowLabel, colors);
  const showResetWording = timeFormat !== 'elapsed' && timeFormat !== 'elapsedAndAbsolute';
  const resetsKey = timeFormat === 'absolute' ? "format.resets" : "format.resetsIn";

  const resetSuffix = reset
    ? showResetLabel && showResetWording
      ? `(${t(resetsKey)} ${reset})`
      : `(${reset})`
    : "";

  if (usageBarEnabled) {
    const body = resetSuffix
      ? `${quotaBarWithWaterline(percent ?? 0, waterline, barWidth, colors)} ${usageDisplay} ${resetSuffix}`
      : `${quotaBarWithWaterline(percent ?? 0, waterline, barWidth, colors)} ${usageDisplay}`;
    return forceLabel ? `${styledLabel} ${body}` : body;
  }

  return resetSuffix
    ? `${styledLabel} ${usageDisplay} ${resetSuffix}`
    : `${styledLabel} ${usageDisplay}`;
}

function normalizeTimeFormat(value: unknown): TimeFormatMode {
  if (
    value === 'absolute'
    || value === 'both'
    || value === 'elapsed'
    || value === 'elapsedAndAbsolute'
  ) {
    return value;
  }

  return 'relative';
}

function limitResetTimeFormat(timeFormat: TimeFormatMode): 'relative' | 'absolute' | 'both' {
  if (timeFormat === 'elapsedAndAbsolute') {
    return 'absolute';
  }

  if (timeFormat === 'elapsed') {
    return 'relative';
  }

  return timeFormat;
}

function formatWindowTime(
  resetAt: Date | null,
  windowMs: number,
  timeFormat: TimeFormatMode,
): string {
  if (timeFormat === 'elapsed') {
    return formatElapsedWindow(resetAt, windowMs);
  }

  if (timeFormat === 'elapsedAndAbsolute') {
    const elapsed = formatElapsedWindow(resetAt, windowMs);
    const absolute = formatResetTime(resetAt, 'absolute');
    if (elapsed && absolute) {
      return `${elapsed}, ${absolute}`;
    }
    return elapsed || absolute;
  }

  return formatResetTime(resetAt, timeFormat);
}

function formatElapsedWindow(resetAt: Date | null, windowMs: number): string {
  if (!resetAt) {
    return '';
  }

  const windowStart = resetAt.getTime() - windowMs;
  const rawElapsed = ((Date.now() - windowStart) / windowMs) * 100;
  const elapsed = Math.max(0, Math.min(100, Math.round(rawElapsed)));
  return `${elapsed}% elapsed`;
}

/**
 * Public entrypoint. Delegates to computeUsageLine for the body, then prepends
 * the plan tier label (e.g. "(max)") when the usage data carries one. This is
 * populated only by the BigModel usage source; stdin/external sources leave
 * tierLabel unset, so this is a no-op for them.
 */
export function renderUsageLine(
  ctx: RenderContext,
  alignLabels = false,
): string | null {
  const result = computeUsageLine(ctx, alignLabels);
  const tierLabel = ctx.usageData?.tierLabel ?? null;
  return result && tierLabel ? `(${tierLabel}) ${result}` : result;
}
