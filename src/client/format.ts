/** Token-count formatting and math shared by the bar and sliders (Core 0.4.0-alpha.2+). */

import { DEFAULTS, applyPolicyPatch, isPureDeletionPatch, mergePolicy, policyRowsOf, resolveRetention, type CompactConfig, type MergedPolicy, type ModelPolicyConfig, type PolicyFields } from '../shared.js'
import { validatePolicyConfig } from '../policy.js'

export function formatTokens(value: number): string {
  if (value < 1_000) return String(Math.round(value))
  if (value < 1_000_000) {
    const scaled = value / 1_000
    return `${scaled >= 100 ? Math.round(scaled) : Math.round(scaled * 10) / 10}k`
  }
  const scaled = value / 1_000_000
  return `${scaled >= 100 ? Math.round(scaled) : Math.round(scaled * 10) / 10}M`
}

/**
 * Mirror of compaction-basic resolveCompactSpec (0.4.0-alpha.2+):
 * `floor(min(W * thresholdRatio, W - headroomTokens))` — the routed output
 * reservation is NOT deducted from the trigger. Returns 0 when the pressure
 * budget (`W - headroomTokens`) is non-positive.
 */
export function thresholdTokens(
  contextWindow: number,
  thresholdRatio: number,
  headroomTokens: number,
): number {
  const pressureBudget = contextWindow - headroomTokens
  if (pressureBudget <= 0) return 0
  return Math.floor(Math.min(contextWindow * thresholdRatio, pressureBudget))
}

/** Verbatim tail budget (ONLY used when `retainTail` is true): ratio of `W - reserve`, or fixed. */
export function retainTokens(
  contextWindow: number,
  reserveTokens: number,
  retainRatio: number,
  retainTokensFixed: number | undefined,
): number {
  if (retainTokensFixed !== undefined) return retainTokensFixed
  const messageBudget = contextWindow - reserveTokens
  if (messageBudget <= 0) return 0
  return Math.floor(messageBudget * retainRatio)
}

/** Recent-dialogue quote cap (`resolveQuoteTokens` in Core); returns 0 in `retainTail` mode. */
export function quoteTokens(
  contextWindow: number | undefined,
  retainTail: boolean,
  quoteRatio: number,
  quoteTokensCap: number,
): number {
  if (retainTail) return 0
  if (contextWindow === undefined || contextWindow <= 0) return quoteTokensCap
  return Math.min(quoteTokensCap, Math.floor(contextWindow * quoteRatio))
}

/** Mirror of compaction-basic output-cap.ts `fittedOutputCap`. */
export function fittedOutputCap(maxTokens: number, contextWindow: number, inputTokens: number): number {
  const room = contextWindow - inputTokens
  return Math.min(maxTokens, Math.floor(room - Math.min(32_768, room / 4)))
}

/**
 * Runtime budget invariant enforced by Core `resolveCompactSpec` on a known
 * routed window `W`: positive pressure budget, summary output room at the
 * trigger (when no explicit summarization route is set), and (only with
 * `retainTail`) positive message budget for ratio retention plus
 * `retainTokens < thresholdTokens`. Static load-time rules are validated
 * separately by `validatePolicyConfig`.
 */
export function runtimeBudgetCheck(
  contextWindow: number | undefined,
  reserveTokens: number,
  merged: MergedPolicy,
): { ok: boolean; reason?: string } {
  if (contextWindow === undefined || contextWindow <= 0) return { ok: true }
  const W = contextWindow
  const T = thresholdTokens(W, merged.thresholdRatio, merged.headroomTokens)
  if (W - merged.headroomTokens <= 0 || T <= 0) {
    return { ok: false, reason: 'headroom' }
  }
  if (merged.summarizationProvider.length === 0) {
    const summaryCap = fittedOutputCap(merged.maxTokens, W, T)
    if (summaryCap < merged.minSummaryTokens) {
      return { ok: false, reason: 'minSummaryTokens' }
    }
  }
  if (merged.retainTail) {
    if (merged.retainTokens === undefined) {
      if (W - reserveTokens <= 0) return { ok: false, reason: 'reserve' }
      const retained = Math.floor((W - reserveTokens) * merged.retainRatio)
      if (retained >= T) return { ok: false, reason: 'retainRatio' }
    } else if (merged.retainTokens >= T) {
      return { ok: false, reason: 'retainTokens' }
    }
  }
  return { ok: true }
}

/**
 * Single candidate-write pre-check shared by `PolicyEditor` and the Dock
 * quick sliders: applies the patch onto the RAW config via `applyPolicyPatch`
 * (which refuses leaf patches over a whole `summaryToolResultLimits` marker),
 * runs Core's load-time validation mirror `validatePolicyConfig`, then checks
 * the resolved policy's runtime budget on the target route's `modelInfo`
 * window (`runtimeBudgetCheck`). Pure: touches no draft, queue or remote.
 */
export function policyCandidateAllowed(args: {
  override: boolean
  globalRaw: CompactConfig
  row: Partial<ModelPolicyConfig>
  patch: Record<string, unknown>
  contextWindow: number | undefined
  reserveTokens: number
  routeOverride?: ModelPolicyConfig | null
}): boolean {
  try {
    if (!args.override) {
      const candidate = structuredClone(args.globalRaw) as Record<string, unknown>
      applyPolicyPatch(candidate, args.patch)
      validatePolicyConfig(candidate as CompactConfig)
      const merged = mergePolicy(candidate as CompactConfig, args.routeOverride ?? null)
      return runtimeBudgetCheck(args.contextWindow, args.reserveTokens, merged).ok
    }
    const routePolicyList = (args.globalRaw as Record<string, unknown>).modelPolicies
    if (routePolicyList !== undefined && !Array.isArray(routePolicyList)) return false
    const provider = (args.row as ModelPolicyConfig).provider
    const model = (args.row as ModelPolicyConfig).model
    if (typeof provider !== 'string' || typeof model !== 'string') return false
    const candidateRow: Record<string, unknown> = { ...args.row }
    applyPolicyPatch(candidateRow, args.patch)
    const cleanRow = structuredClone(candidateRow) as unknown as ModelPolicyConfig
    const deletionsOnly = isPureDeletionPatch(args.patch)
    const bare = Object.keys(cleanRow).every(k => k === 'provider' || k === 'model')
    const nextRows = policyRowsOf(args.globalRaw).map(r => ({ ...r }))
    const idx = nextRows.findIndex(r => r.provider === provider && r.model === model)
    if (deletionsOnly && bare) {
      if (idx >= 0) nextRows.splice(idx, 1)
    } else if (idx < 0) nextRows.push(cleanRow)
    else nextRows[idx] = cleanRow
    const candidateGlobal: CompactConfig = { ...args.globalRaw, modelPolicies: nextRows }
    validatePolicyConfig(candidateGlobal)
    const effectiveRow = nextRows.find(r => r.provider === provider && r.model === model) ?? null
    const merged = mergePolicy(candidateGlobal, effectiveRow)
    return runtimeBudgetCheck(args.contextWindow, args.reserveTokens, merged).ok
  } catch {
    return false
  }
}

/**
 * Whether clearing an override (`key` on `row` → inherit `globalRaw`) or
 * removing the whole override row (`key === 'row'`) would move the route onto
 * a budget that Core's `resolveCompactSpec` refuses at runtime on the known
 * window. Runs the SAME `mergePolicy` + `runtimeBudgetCheck` pair for every key.
 */
export function clearViolatesRuntimeInvariant(
  contextWindow: number | undefined,
  reserveTokens: number,
  key: keyof PolicyFields | 'row',
  row: Partial<ModelPolicyConfig>,
  globalRaw: CompactConfig,
): boolean {
  if (contextWindow === undefined || contextWindow <= 0) return false
  const postRow = key === 'row' ? null : ({ ...row } as ModelPolicyConfig)
  if (postRow !== null) delete postRow[key as keyof PolicyFields]
  const merged = mergePolicy(globalRaw, postRow)
  return !runtimeBudgetCheck(contextWindow, reserveTokens, merged).ok
}

/**
 * Ratio slider bounds. The `retainRatio < thresholdRatio` relation only applies
 * to scopes whose effective `retainTail` is true and that retain by ratio; quote
 * mode never couples `thresholdRatio` to a retention ratio. Model-policy rows
 * are read through `policyRowsOf` so a `!!js` array marker never throws.
 */
export function ratioSliderBounds(global: CompactConfig, policy?: PolicyFields): {
  thresholdMin: number
  thresholdMax: number
  retainMin: number
  retainMax: number
} {
  const threshold = policy?.thresholdRatio ?? global.thresholdRatio ?? DEFAULTS.thresholdRatio
  const scopeRatioTail = (policy?.retainTail ?? global.retainTail ?? false)
    && resolveRetention(global, policy).retainRatio !== undefined
  const retention = scopeRatioTail ? resolveRetention(global, policy).retainRatio ?? 0 : 0
  let highestRetention = retention
  let lowestThreshold = threshold
  if (policy === undefined) {
    for (const model of policyRowsOf(global)) {
      if ((model.retainTail ?? global.retainTail ?? false) !== true) continue
      if (model.thresholdRatio === undefined) {
        const rowRatio = resolveRetention(global, model).retainRatio
        if (rowRatio !== undefined) highestRetention = Math.max(highestRetention, rowRatio)
      }
      if (model.retainRatio === undefined && model.retainTokens === undefined) {
        lowestThreshold = Math.min(lowestThreshold, model.thresholdRatio ?? threshold)
      }
    }
  }

  const retentionPercent = Math.round(highestRetention * 100)
  const thresholdPercent = Math.round(lowestThreshold * 100)
  const nextThreshold = (retentionPercent + Number(retentionPercent / 100 <= highestRetention)) / 100
  const previousRetention = (thresholdPercent - Number(thresholdPercent / 100 >= lowestThreshold)) / 100
  const thresholdMin = scopeRatioTail
    ? Math.max(Math.min(0.4, threshold), Math.min(threshold, nextThreshold))
    : Math.min(0.4, threshold)
  const retainMax = scopeRatioTail
    ? Math.max(
      Math.min(0.6, previousRetention > 0 ? previousRetention : lowestThreshold / 2),
      retention !== undefined && retention < lowestThreshold ? retention : 0,
    )
    : 0.6
  return {
    thresholdMin,
    thresholdMax: Math.max(0.95, threshold),
    retainMin: Math.min(0.02, retainMax),
    retainMax,
  }
}

/**
 * Runtime-token-domain bounds for the fixed-token sliders on a known window:
 * `headroomTokens` must keep `W - headroom > 0`, and in `retainTail` mode leave
 * room above the resolved retention (`retained < T` — with `W - headroom` on
 * the left, reserve is NOT deducted a second time). `minSummaryTokens` output
 * space constraints can be non-contiguous and are enforced exactly per
 * candidate value by `runtimeBudgetCheck` before any write is scheduled.
 */
export function tokenSliderBounds(
  contextWindow: number | undefined,
  reserveTokens: number,
  thresholdRatio: number,
  headroomTokens: number,
  retention: { retainRatio?: number | undefined; retainTokens?: number | undefined },
  retainTail = true,
): { retainTokensMax: number | undefined; headroomTokensMax: number | undefined } {
  if (contextWindow === undefined || contextWindow <= 0) {
    return { retainTokensMax: undefined, headroomTokensMax: undefined }
  }
  const snapDown = (v: number): number => Math.floor(v / 1024) * 1024
  const windowHeadroomCap = snapDown(contextWindow - 1)
  if (!retainTail) {
    return { retainTokensMax: undefined, headroomTokensMax: windowHeadroomCap }
  }
  const trigger = thresholdTokens(contextWindow, thresholdRatio, headroomTokens)
  const retainCap = trigger > 0 ? snapDown(trigger - 1) : 0
  const messageBudget = contextWindow - reserveTokens
  const retainEstimate = retention.retainTokens !== undefined
    ? retention.retainTokens
    : Math.floor(Math.max(messageBudget, 0) * (retention.retainRatio ?? 0))
  const headroomCap = snapDown(Math.min(contextWindow - 1, contextWindow - retainEstimate - 1))
  return {
    retainTokensMax: retainCap,
    headroomTokensMax: Math.min(windowHeadroomCap, headroomCap),
  }
}
