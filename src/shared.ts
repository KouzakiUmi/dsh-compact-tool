/**
 * Wire + domain vocabulary shared by the host remote service and the client
 * bundle. Hand-mirrored from `@deepseek-ai/dsh-compaction-basic` (config.ts at
 * 0.4.0-alpha.2 / 0.4.0-rc.1): the plugin writes `compaction-basic`'s config
 * object through the profile ConfigEditor, so field names must stay
 * byte-identical. `compactionRetries` was removed by the engine in 0.4.0-alpha.1
 * and is NOT part of this vocabulary.
 */

/** compaction-basic plugin loader entry id (cordis.patch `id`). */
export const COMPACTION_ENTRY_ID = 'compaction-basic'

/** Remote namespace + Cordis service key owned by this plugin on the host. */
export const COMPACT_TOOL_NS = 'compactTool'

/** Tool-result middle-prune limits inside a summary or quote. */
export interface ToolResultLimits {
  thresholdChars?: number | undefined
  headChars?: number | undefined
  tailChars?: number | undefined
}

/** Fully resolved tool-result limits (all three keys concrete). */
export interface ResolvedToolResultLimits {
  thresholdChars: number
  headChars: number
  tailChars: number
}

/** Fields of one compaction policy (global config or one modelPolicies row). */
export interface PolicyFields {
  thresholdRatio?: number | undefined
  headroomTokens?: number | undefined
  retainTail?: boolean | undefined
  retainRatio?: number | undefined
  retainTokens?: number | undefined
  quoteRatio?: number | undefined
  quoteTokens?: number | undefined
  quoteBeforeSummary?: boolean | undefined
  includeFailedToolCalls?: boolean | undefined
  summarizationProvider?: string | undefined
  summarizationModel?: string | undefined
  maxTokens?: number | undefined
  minSummaryTokens?: number | undefined
  maxSummaryOmissions?: number | undefined
  summaryToolResultLimits?: ToolResultLimits | undefined
  maxPressureFailures?: number | undefined
  maxOverflowRetries?: number | undefined
}

/** Full raw config object stored under compaction-basic's patch entry. */
export interface CompactConfig extends PolicyFields {
  modelPolicies?: ModelPolicyConfig[] | undefined
  auto?: boolean | undefined
}

/** One exact provider/model override row. */
export interface ModelPolicyConfig extends PolicyFields {
  provider: string
  model: string
}

/** `patchGlobal` argument: value sets the key; null removes it. */
export type PolicyPatch = Partial<Record<keyof CompactConfig | 'compactionRetries', unknown>>

/** Policy keys shared by top-level defaults and modelPolicies rows (17 keys). */
export const POLICY_KEYS = [
  'thresholdRatio', 'headroomTokens',
  'retainTail', 'retainRatio', 'retainTokens',
  'quoteRatio', 'quoteTokens', 'quoteBeforeSummary', 'includeFailedToolCalls',
  'summarizationProvider', 'summarizationModel',
  'maxTokens', 'minSummaryTokens', 'maxSummaryOmissions',
  'summaryToolResultLimits', 'maxPressureFailures', 'maxOverflowRetries',
] as const

/** Top-level keys accepted by compaction-basic's resolveConfig (19 keys). */
export const GLOBAL_KEYS = [...POLICY_KEYS, 'modelPolicies', 'auto'] as const

/** Writable sub-keys of summaryToolResultLimits. */
export const SUMMARY_LIMIT_KEYS = ['thresholdChars', 'headChars', 'tailChars'] as const

/** Default tool-result limits mirrored from compaction-basic config.ts. */
export const DEFAULT_SUMMARY_TOOL_RESULT_LIMITS: ResolvedToolResultLimits = {
  thresholdChars: 2_048,
  headChars: 1_536,
  tailChars: 448,
}

/** Code-point length of the pruner's middle marker (`PRUNE_MARKER_CHARS` in Core). */
export const PRUNE_MARKER_CHARS = 39

/** Defaults duplicated from compaction-basic resolveConfig for UI hints. */
export const DEFAULTS = {
  thresholdRatio: 0.9,
  headroomTokens: 32_768,
  maxTokens: 65_536,
  minSummaryTokens: 16_384,
  retainTail: false,
  retainRatio: 0.16,
  quoteRatio: 0.16,
  quoteTokens: 32_768,
  quoteBeforeSummary: false,
  includeFailedToolCalls: false,
  maxSummaryOmissions: 3,
  maxPressureFailures: 3,
  maxOverflowRetries: 1,
  auto: true,
} as const

/** Marker length independent of headroom (mirrors DEFAULT_SUMMARY_TOKENS in Core). */
export const DEFAULT_SUMMARY_MAX_TOKENS = 65_536

type Retention = { retainRatio: number; retainTokens?: never } | { retainRatio?: never; retainTokens: number }

/** True for an unevaluated `!!js` marker as reconstructed by ConfigEditor (single-key map). */
export function isJsExpr(value: unknown): value is { __jsExpr: string } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value as Record<string, unknown>).length === 1
    && typeof (value as Record<string, unknown>).__jsExpr === 'string'
}

/** Plain non-marker, non-array object. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !isJsExpr(value)
}

/** Literal modelPolicies rows, or [] when the field is an unevaluated `!!js` marker. */
export function policyRowsOf(config: CompactConfig): ModelPolicyConfig[] {
  const rows = (config as Record<string, unknown>).modelPolicies
  return Array.isArray(rows) ? rows as ModelPolicyConfig[] : []
}

/**
 * Apply one field patch to a raw config row (in place). `null` deletes a key.
 * `summaryToolResultLimits` merges leaf-by-leaf (with `null` deleting one leaf)
 * so editing one limit never snapshots the other inherited limits into a row.
 * Passing a whole marker value for `summaryToolResultLimits` replaces it whole.
 */
export function applyPolicyPatch(target: Record<string, unknown>, patch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'summaryToolResultLimits' && value !== null && isPlainObject(value)) {
      const existing = target.summaryToolResultLimits
      if (isJsExpr(existing)) {
        throw new Error('summaryToolResultLimits is a !!js expression; replace it as a whole value or clear it (null) before setting individual sub-keys')
      }
      const next: Record<string, unknown> = isPlainObject(existing) ? { ...existing } : {}
      for (const [subKey, subValue] of Object.entries(value)) {
        if (subValue === null) delete next[subKey]
        else next[subKey] = structuredClone(subValue)
      }
      if (Object.keys(next).length === 0) delete target.summaryToolResultLimits
      else target.summaryToolResultLimits = next
      continue
    }
    if (value === null) delete target[key]
    else target[key] = structuredClone(value)
  }
}

/** True when `next.summaryToolResultLimits` is a leaf patch object (not null/marker). */
function isLimitsLeafPatch(value: unknown): boolean {
  return value !== null && isPlainObject(value)
}

/**
 * Two patches on the same scope can merge into ONE incremental wire patch only
 * if `apply(orig, combine(p1, p2)) === apply(apply(orig, p1), p2)` for EVERY
 * original target. A whole-object `null` deletion followed by a leaf patch
 * cannot be expressed as one leaf merge (leaves on the original object would
 * resurrect), so the queue must flush sequentially instead of combining them.
 */
export function canCombinePolicyPatches(prev: Record<string, unknown>, next: Record<string, unknown>): boolean {
  if (prev.summaryToolResultLimits === null && isLimitsLeafPatch(next.summaryToolResultLimits)) return false
  return true
}

/**
 * Compose two consecutive debounced patches into one wire patch. Satisfies
 * `apply(apply(orig, prev), next) === apply(orig, result)` for all targets.
 * Throws if the pair cannot be combined incrementally (see `canCombinePolicyPatches` —
 * callers such as `writeQueue` flush the previous write first in that case).
 */
export function combinePolicyPatches(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  if (!canCombinePolicyPatches(prev, next)) {
    throw new Error('cannot combine summaryToolResultLimits whole-object deletion with a following leaf patch in one incremental patch; flush sequentially')
  }
  const out: Record<string, unknown> = { ...prev }
  for (const [key, value] of Object.entries(next)) {
    if (key === 'summaryToolResultLimits' && value !== null && isPlainObject(value)) {
      const before = out.summaryToolResultLimits
      out.summaryToolResultLimits = before !== null && isPlainObject(before)
        ? { ...before, ...value }
        : { ...value }
      continue
    }
    out[key] = value
  }
  return out
}

/**
 * True when every entry of an already-validated patch is a deletion: either a
 * top-level `null` value or a `summaryToolResultLimits` leaf patch whose keys
 * are all `null`. An empty `{}` patch is NOT pure deletion (it is the explicit
 * bare-row create used by the UI's "custom policy" toggle).
 */
export function isPureDeletionPatch(patch: Record<string, unknown>): boolean {
  const entries = Object.entries(patch)
  if (entries.length === 0) return false
  return entries.every(([key, value]) => {
    if (value === null) return true
    if (key === 'summaryToolResultLimits' && isPlainObject(value)) {
      return Object.values(value).every(v => v === null)
    }
    return false
  })
}

/** Merge tool-result limits by sub-key (`override` leaf ?? `base` leaf). */
export function mergeToolResultLimits(
  base: ToolResultLimits,
  override?: ToolResultLimits | null,
): ResolvedToolResultLimits {
  return {
    thresholdChars: override?.thresholdChars ?? base.thresholdChars ?? DEFAULT_SUMMARY_TOOL_RESULT_LIMITS.thresholdChars,
    headChars: override?.headChars ?? base.headChars ?? DEFAULT_SUMMARY_TOOL_RESULT_LIMITS.headChars,
    tailChars: override?.tailChars ?? base.tailChars ?? DEFAULT_SUMMARY_TOOL_RESULT_LIMITS.tailChars,
  }
}

/** Effective retention mode for a row: explicit mode replaces the global mode as a unit. */
export function resolveRetention(global: PolicyFields, policy?: PolicyFields | null): Retention {
  if (policy?.retainTokens !== undefined) return { retainTokens: policy.retainTokens }
  if (policy?.retainRatio !== undefined) return { retainRatio: policy.retainRatio }
  if (global.retainTokens !== undefined) return { retainTokens: global.retainTokens }
  if (global.retainRatio !== undefined) return { retainRatio: global.retainRatio }
  return { retainRatio: DEFAULTS.retainRatio }
}

/** describe() wire result. */
export interface DescribeResult {
  /** Whether a writable compaction-basic config was found at all. */
  available: boolean
  /** Logical entry id for the compaction plugin ('compaction-basic'). */
  entryId: string
  /** Preset ids whose `config.plugins` include a compaction group. */
  presets?: string[] | undefined
  /** The preset the read path resolved to (default preset when present). */
  presetId?: string | undefined
  /** Explicit config rows currently in the profile patch (detached). */
  config: CompactConfig
  /** Defaults after compaction-basic resolution, for placeholder display. */
  defaults: {
    thresholdRatio: number
    headroomTokens: number
    maxTokens: number
    minSummaryTokens: number
    retainTail: boolean
    retainRatio: number
    quoteRatio: number
    quoteTokens: number
    maxSummaryOmissions: number
    maxPressureFailures: number
    maxOverflowRetries: number
    auto: boolean
  }
}

export interface ProviderInfo {
  id: string
  name: string
}

export interface ModelInfoLite {
  provider: string
  model: string
  name: string
}

export interface CatalogResult {
  providers: ProviderInfo[]
  /** provider id → models advertised by that provider's adapter. */
  models: Record<string, ModelInfoLite[]>
}

export interface ModelInfoResult {
  provider: string
  model: string
  name: string
  contextWindow?: number | undefined
}

export type MergedPolicy = Required<Omit<PolicyFields, 'retainRatio' | 'retainTokens' | 'summaryToolResultLimits'>>
  & Retention
  & { summaryToolResultLimits: ResolvedToolResultLimits }

export interface EffectiveResult {
  provider: string
  model: string
  /** Raw explicit global policy fields (NOT filled with defaults). */
  global: PolicyFields & { auto: boolean }
  policy: ModelPolicyConfig | null
  merged: MergedPolicy
  /** Global policy resolved WITHOUT the override — the UI's reset target. */
  base: MergedPolicy
}

/**
 * Merge one override over a RAW global row with compaction-basic's resolution
 * chains. `global` MUST be the raw explicit config (never an already-resolved
 * `base`), otherwise `base.maxTokens` would mask a row's `headroomTokens`
 * backfill and `base.minSummaryTokens` would be inherited as an explicit floor.
 *
 * Mirrors `resolveConfig` + `resolveTargetPolicy` on Core 0.4.0-alpha.2+:
 * - `maxTokens` = row.max ?? global.max ?? row.headroom ?? global.headroom ?? 65536;
 * - `minSummaryTokens` = row.min ?? global.rawMin ?? min(16384, resolvedMaxTokens)
 *   (an unset global minSummaryTokens is NOT pre-resolved against global max);
 * - retention mode: explicit row ratio/fixed replaces the global form as a unit.
 */
export function mergePolicy(global: CompactConfig, policy: ModelPolicyConfig | null): MergedPolicy {
  const retention = resolveRetention(global, policy)
  const maxTokens = policy?.maxTokens
    ?? global.maxTokens
    ?? policy?.headroomTokens
    ?? global.headroomTokens
    ?? DEFAULT_SUMMARY_MAX_TOKENS
  const minSummaryTokens = policy?.minSummaryTokens
    ?? global.minSummaryTokens
    ?? Math.min(DEFAULTS.minSummaryTokens, maxTokens)
  const resolvedRetention: Retention = retention.retainTokens !== undefined
    ? { retainTokens: retention.retainTokens }
    : { retainRatio: retention.retainRatio }
  return {
    thresholdRatio: policy?.thresholdRatio ?? global.thresholdRatio ?? DEFAULTS.thresholdRatio,
    headroomTokens: policy?.headroomTokens ?? global.headroomTokens ?? DEFAULTS.headroomTokens,
    retainTail: policy?.retainTail ?? global.retainTail ?? DEFAULTS.retainTail,
    ...resolvedRetention,
    quoteRatio: policy?.quoteRatio ?? global.quoteRatio ?? DEFAULTS.quoteRatio,
    quoteTokens: policy?.quoteTokens ?? global.quoteTokens ?? DEFAULTS.quoteTokens,
    quoteBeforeSummary: policy?.quoteBeforeSummary ?? global.quoteBeforeSummary ?? DEFAULTS.quoteBeforeSummary,
    includeFailedToolCalls: policy?.includeFailedToolCalls ?? global.includeFailedToolCalls ?? DEFAULTS.includeFailedToolCalls,
    summarizationProvider: policy?.summarizationProvider ?? global.summarizationProvider ?? '',
    summarizationModel: policy?.summarizationModel ?? global.summarizationModel ?? '',
    maxTokens,
    minSummaryTokens,
    maxSummaryOmissions: policy?.maxSummaryOmissions ?? global.maxSummaryOmissions ?? DEFAULTS.maxSummaryOmissions,
    summaryToolResultLimits: {
      thresholdChars: policy?.summaryToolResultLimits?.thresholdChars ?? global.summaryToolResultLimits?.thresholdChars ?? DEFAULT_SUMMARY_TOOL_RESULT_LIMITS.thresholdChars,
      headChars: policy?.summaryToolResultLimits?.headChars ?? global.summaryToolResultLimits?.headChars ?? DEFAULT_SUMMARY_TOOL_RESULT_LIMITS.headChars,
      tailChars: policy?.summaryToolResultLimits?.tailChars ?? global.summaryToolResultLimits?.tailChars ?? DEFAULT_SUMMARY_TOOL_RESULT_LIMITS.tailChars,
    },
    maxPressureFailures: policy?.maxPressureFailures ?? global.maxPressureFailures ?? DEFAULTS.maxPressureFailures,
    maxOverflowRetries: policy?.maxOverflowRetries ?? global.maxOverflowRetries ?? DEFAULTS.maxOverflowRetries,
  }
}
