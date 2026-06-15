import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { createHash } from 'node:crypto';
import { getHudPluginDir, getClaudeConfigDir } from './claude-config-dir.js';
import { createDebug } from './debug.js';
import type { UsageData } from './types.js';

const debug = createDebug('bigmodel');

export const BIGMODEL_API_URL = 'https://bigmodel.cn/api/monitor/usage/quota/limit';
// Detection marker in ANTHROPIC_BASE_URL. We also loosely match "bigmodel.cn".
export const BIGMODEL_BASE_URL_MARKER = 'open.bigmodel.cn/api/anthropic';
// Cache freshness — statusline ticks every ~300ms, so we cache the fetched
// usage to avoid hammering the BigModel API on every render.
export const BIGMODEL_USAGE_FRESHNESS_MS = 120_000; // 2 minutes
export const BIGMODEL_FETCH_TIMEOUT_MS = 8_000;

const CACHE_FILENAME = 'bigmodel-usage.json';

// TOKENS_LIMIT `unit` enum (BigModel API): 3 = per-5-hour window, 6 = weekly.
const UNIT_FIVE_HOUR = 3;
const UNIT_WEEKLY = 6;

export interface BigmodelCredentials {
  authorization: string;
  organization?: string;
  project?: string;
}

type FetchImpl = typeof globalThis.fetch;

// ---------------------------------------------------------------------------
// Credential + provider detection
//
// `process.env` is preferred (Claude Code injects settings.json `env` into the
// statusline child process). We fall back to reading settings.json /
// settings.local.json directly so the feature still works on any Claude Code
// version that does not propagate custom env keys.
// ---------------------------------------------------------------------------

function readEnvFromSettingsFile(filePath: string): Record<string, string> {
  try {
    if (!fs.existsSync(filePath)) return {};
    const content = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(content) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const env = (parsed as { env?: unknown }).env;
    if (!env || typeof env !== 'object' || Array.isArray(env)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

function readSettingsEnv(homeDir: string): Record<string, string> {
  const claudeDir = getClaudeConfigDir(homeDir);
  // Local overrides win over user settings.
  return {
    ...readEnvFromSettingsFile(path.join(claudeDir, 'settings.json')),
    ...readEnvFromSettingsFile(path.join(claudeDir, 'settings.local.json')),
  };
}

export function getSettingsEnvValue(key: string, homeDir: string = os.homedir()): string | undefined {
  const envValue = process.env[key];
  if (envValue && envValue.trim()) return envValue.trim();
  const value = readSettingsEnv(homeDir)[key];
  return value && value.trim() ? value.trim() : undefined;
}

export function isBigmodelProvider(homeDir: string = os.homedir()): boolean {
  const baseUrl = getSettingsEnvValue('ANTHROPIC_BASE_URL', homeDir);
  if (!baseUrl) return false;
  const lower = baseUrl.toLowerCase();
  return lower.includes(BIGMODEL_BASE_URL_MARKER) || lower.includes('bigmodel.cn');
}

export function getBigmodelCredentials(homeDir: string = os.homedir()): BigmodelCredentials | null {
  const authorization = getSettingsEnvValue('bigmodel_authorization', homeDir);
  if (!authorization) return null;
  return {
    authorization,
    organization: getSettingsEnvValue('bigmodel_organization', homeDir),
    project: getSettingsEnvValue('bigmodel_project', homeDir),
  };
}

// ---------------------------------------------------------------------------
// Response parsing (pure function — primary unit-test target)
// ---------------------------------------------------------------------------

interface BigmodelLimit {
  type?: string;
  unit?: number;
  percentage?: number;
  nextResetTime?: number;
}

interface BigmodelResponseData {
  limits?: BigmodelLimit[];
  level?: string;
}

interface BigmodelResponse {
  code?: number;
  success?: boolean;
  data?: BigmodelResponseData;
}

function parseResetAt(value: unknown): Date | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  // BigModel returns millisecond timestamps.
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parsePercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(Math.min(100, Math.max(0, value)));
}

export function parseBigmodelUsageResponse(raw: unknown): UsageData | null {
  if (!raw || typeof raw !== 'object') return null;
  const resp = raw as BigmodelResponse;
  if (resp.success === false) return null;
  const data = resp.data;
  if (!data || typeof data !== 'object') return null;

  let fiveHour: number | null = null;
  let sevenDay: number | null = null;
  let fiveHourResetAt: Date | null = null;
  let sevenDayResetAt: Date | null = null;

  const limits = Array.isArray(data.limits) ? data.limits : [];
  for (const limit of limits) {
    if (!limit || typeof limit !== 'object') continue;
    if (limit.type !== 'TOKENS_LIMIT') continue;
    if (limit.unit === UNIT_FIVE_HOUR) {
      fiveHour = parsePercent(limit.percentage);
      fiveHourResetAt = parseResetAt(limit.nextResetTime);
    } else if (limit.unit === UNIT_WEEKLY) {
      sevenDay = parsePercent(limit.percentage);
      sevenDayResetAt = parseResetAt(limit.nextResetTime);
    }
  }

  if (fiveHour === null && sevenDay === null) return null;

  const level = typeof data.level === 'string' && data.level.trim() ? data.level.trim() : null;
  const usage: UsageData = {
    fiveHour,
    sevenDay,
    fiveHourResetAt,
    sevenDayResetAt,
  };
  if (level) usage.tierLabel = level;
  return usage;
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

export async function fetchBigmodelUsage(
  creds: BigmodelCredentials,
  options: { fetchImpl?: FetchImpl; timeoutMs?: number } = {},
): Promise<UsageData | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? BIGMODEL_FETCH_TIMEOUT_MS;
  if (typeof fetchImpl !== 'function') return null;

  const headers: Record<string, string> = {
    accept: 'application/json, text/plain, */*',
    'accept-language': 'zh',
    authorization: creds.authorization,
  };
  if (creds.organization) headers['bigmodel-organization'] = creds.organization;
  if (creds.project) headers['bigmodel-project'] = creds.project;

  try {
    const response = await fetchImpl(BIGMODEL_API_URL, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response || !response.ok) {
      debug(`usage request non-ok: status ${response?.status ?? 'unknown'}`);
      return null;
    }
    const json = await response.json();
    return parseBigmodelUsageResponse(json);
  } catch (error) {
    debug('usage fetch error:', error instanceof Error ? error.message : String(error));
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cache (single account-scoped file; atomic write, org/project keyed)
// ---------------------------------------------------------------------------

interface BigmodelCacheFile {
  updated_at: number;
  org_project_key: string;
  five_hour: { used_percentage: number | null; resets_at: string | null };
  seven_day: { used_percentage: number | null; resets_at: string | null };
  level: string | null;
}

function getCachePath(homeDir: string): string {
  return path.join(getHudPluginDir(homeDir), CACHE_FILENAME);
}

export function orgProjectKey(creds: BigmodelCredentials): string {
  return createHash('sha256')
    .update(`${creds.organization ?? ''}|${creds.project ?? ''}`)
    .digest('hex');
}

function toUsageData(cache: BigmodelCacheFile): UsageData {
  const usage: UsageData = {
    fiveHour: cache.five_hour.used_percentage,
    sevenDay: cache.seven_day.used_percentage,
    fiveHourResetAt: cache.five_hour.resets_at ? new Date(cache.five_hour.resets_at) : null,
    sevenDayResetAt: cache.seven_day.resets_at ? new Date(cache.seven_day.resets_at) : null,
  };
  if (cache.level) usage.tierLabel = cache.level;
  return usage;
}

function fromUsageData(usage: UsageData, key: string, now: number): BigmodelCacheFile {
  return {
    updated_at: now,
    org_project_key: key,
    five_hour: {
      used_percentage: usage.fiveHour,
      resets_at: usage.fiveHourResetAt?.toISOString() ?? null,
    },
    seven_day: {
      used_percentage: usage.sevenDay,
      resets_at: usage.sevenDayResetAt?.toISOString() ?? null,
    },
    level: usage.tierLabel ?? null,
  };
}

function isCacheShape(value: unknown): value is BigmodelCacheFile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.updated_at === 'number'
    && typeof v.org_project_key === 'string'
    && v.five_hour !== null && typeof v.five_hour === 'object' && !Array.isArray(v.five_hour)
    && v.seven_day !== null && typeof v.seven_day === 'object' && !Array.isArray(v.seven_day)
  );
}

export function readBigmodelCache(
  homeDir: string,
  expectedKey: string | null,
): UsageData | null {
  try {
    const cachePath = getCachePath(homeDir);
    if (!fs.existsSync(cachePath)) return null;
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!isCacheShape(parsed)) return null;
    // Account switched (different org/project) → treat as a miss.
    if (expectedKey && parsed.org_project_key !== expectedKey) return null;
    return toUsageData(parsed);
  } catch {
    return null;
  }
}

export function writeBigmodelCache(
  homeDir: string,
  usage: UsageData,
  key: string,
  now: number,
): void {
  let tmpPath: string | null = null;
  try {
    const cachePath = getCachePath(homeDir);
    const dir = path.dirname(cachePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(cachePath);
    tmpPath = path.join(dir, `.${base}.${process.pid}.${now}.tmp`);
    const payload = fromUsageData(usage, key, now);
    fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    fs.renameSync(tmpPath, cachePath);
    fs.chmodSync(cachePath, 0o600);
  } catch {
    if (tmpPath) {
      try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
    }
    // Cache write failures are non-fatal.
  }
}

function isCacheFresh(homeDir: string, now: number): boolean {
  try {
    const stat = fs.statSync(getCachePath(homeDir));
    return now - stat.mtimeMs < BIGMODEL_USAGE_FRESHNESS_MS;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Main entrypoint (wired into MainDeps in index.ts)
// ---------------------------------------------------------------------------

export type BigmodelDeps = {
  homeDir?: () => string;
  fetchImpl?: FetchImpl;
};

/**
 * Resolve BigModel usage for the current statusline tick.
 *
 * Strategy:
 *   1. Not a BigModel backend → null (let other usage sources try).
 *   2. Fresh cache hit → return cached usage without fetching.
 *   3. Stale/missing + no credentials → return stale cache (if any) else null.
 *   4. Stale/missing + credentials → fetch; on success write cache + return;
 *      on failure fall back to stale cache (if any) else null.
 */
export async function getUsageFromBigModel(
  now: number = Date.now(),
  deps: BigmodelDeps = {},
): Promise<UsageData | null> {
  const homeDir = (deps.homeDir ?? os.homedir)();

  if (!isBigmodelProvider(homeDir)) return null;

  const creds = getBigmodelCredentials(homeDir);
  const expectedKey = creds ? orgProjectKey(creds) : null;

  if (isCacheFresh(homeDir, now)) {
    const cached = readBigmodelCache(homeDir, expectedKey);
    if (cached) return cached;
  }

  if (!creds) {
    // No credentials available — degrade to whatever stale cache we have.
    return readBigmodelCache(homeDir, null);
  }

  const fetched = await fetchBigmodelUsage(creds, { fetchImpl: deps.fetchImpl });
  if (fetched) {
    writeBigmodelCache(homeDir, fetched, expectedKey!, now);
    return fetched;
  }

  return readBigmodelCache(homeDir, expectedKey);
}
