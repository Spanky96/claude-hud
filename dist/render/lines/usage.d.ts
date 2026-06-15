import type { RenderContext } from "../../types.js";
/**
 * Public entrypoint. Delegates to computeUsageLine for the body, then prepends
 * the plan tier label (e.g. "(max)") when the usage data carries one. This is
 * populated only by the BigModel usage source; stdin/external sources leave
 * tierLabel unset, so this is a no-op for them.
 */
export declare function renderUsageLine(ctx: RenderContext, alignLabels?: boolean): string | null;
//# sourceMappingURL=usage.d.ts.map