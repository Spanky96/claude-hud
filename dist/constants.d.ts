/**
 * Autocompact buffer percentage.
 *
 * NOTE: This value is applied as a percentage of Claude Code's reported
 * context window size. The `33k/200k` example is just the 200k-window case.
 * It is empirically derived from current Claude Code `/context` output, is
 * not officially documented by Anthropic, and may need adjustment if users
 * report mismatches in future Claude Code versions.
 */
export declare const AUTOCOMPACT_BUFFER_PERCENT = 0.165;
/** 5-hour subscriber usage window (ms). Used by usage rendering + waterline. */
export declare const FIVE_HOUR_WINDOW_MS: number;
/** 7-day subscriber usage window (ms). */
export declare const SEVEN_DAY_WINDOW_MS: number;
//# sourceMappingURL=constants.d.ts.map