/**
 * Load-time validation mirror of `@deepseek-ai/dsh-compaction-basic`'s
 * `resolveConfig` (Core 0.4.0-alpha.2 / 0.4.0-rc.1).
 *
 * Kept dependency-free (no cordis / typert / node imports) so BOTH the Host
 * write gate and the browser client (candidate pre-check before enqueueing a
 * write) run the exact same rules.
 *
 * `!!js` values arrive from ConfigEditor as single-key `{ __jsExpr }` markers.
 * Their values are unknown before evaluation, so type/value assertions defer
 * them instead of failing, and cross-field comparisons record the consulted
 * positions into `deferred` (a multiset: position → count). The caller's
 * certifiability gate then refuses writes whose positions intersect deferred
 * steps they cannot prove.
 */

import {
  DEFAULT_SUMMARY_TOOL_RESULT_LIMITS,
  DEFAULTS,
  PRUNE_MARKER_CHARS,
  isJsExpr,
  type CompactConfig,
} from './shared.js'

/** Top-level keys accepted by compaction-basic on Core 0.4.0-alpha.2+. */
export const TOP_CONFIG_KEYS = new Set([
  'thresholdRatio', 'headroomTokens',
  'retainTail', 'retainRatio', 'retainTokens',
  'quoteRatio', 'quoteTokens', 'quoteBeforeSummary', 'includeFailedToolCalls',
  'summarizationProvider', 'summarizationModel',
  'maxTokens', 'minSummaryTokens', 'maxSummaryOmissions',
  'summaryToolResultLimits', 'maxPressureFailures', 'maxOverflowRetries',
  'modelPolicies', 'auto',
])

/** modelPolicies row keys: policy keys plus route identity. */
export const ROW_CONFIG_KEYS = new Set([
  'provider', 'model',
  ...[...TOP_CONFIG_KEYS].filter(key => key !== 'modelPolicies' && key !== 'auto'),
])

const SUMMARY_LIMIT_DEFAULTS = DEFAULT_SUMMARY_TOOL_RESULT_LIMITS

export class PolicyValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PolicyValidationError'
  }
}

/**
 * Whether `written` positions intersect a deferred validation position.
 * Covers:
 * - exact position hits;
 * - parent/child `summaryToolResultLimits` overlap (writing the whole object
 *   touches every leaf; writing a leaf touches the whole-object step);
 * - row-generic `r:<key>` positions intersecting literal row positions
 *   (`row:<provider>NUL<model>:<key>`) and vice versa;
 * - whole-array `g.modelPolicies` replacement touching any row position.
 */
export function positionsIntersect(written: ReadonlySet<string>, position: string): boolean {
  if (written.has(position)) return true
  if (written.has('g.modelPolicies') && /^r(?:ow:|[:.])/.test(position)) return true

  // summaryToolResultLimits whole-object <-> leaf overlap
  const limitLeaf = (pos: string): string | undefined => {
    const marker = '.summaryToolResultLimits.'
    const idx = pos.indexOf(marker)
    if (idx < 0) return undefined
    return pos.slice(0, idx) + '.summaryToolResultLimits'
  }
  if (position.endsWith('.summaryToolResultLimits')) {
    for (const w of written) {
      if (w.startsWith(position + '.')) return true
    }
  } else {
    const parent = limitLeaf(position)
    if (parent !== undefined && written.has(parent)) return true
  }

  // Row-generic positions `r:<field>` (expression-identity rows) vs `row:...:<field>`
  // (provider/model may contain ':', so split on the NUL separator first).
  const rowField = (pos: string): string | undefined => {
    if (pos.startsWith('r:')) return pos.slice(2)
    if (pos.startsWith('row:')) {
      const nul = pos.indexOf('\u0000')
      if (nul < 0) return undefined
      const colon = pos.indexOf(':', nul + 1)
      return colon >= 0 ? pos.slice(colon + 1) : undefined
    }
    return undefined
  }
  const field = rowField(position)
  if (field !== undefined) {
    for (const w of written) {
      const wField = rowField(w)
      if (wField === undefined) continue
      if (wField === field) return true
      if (field.startsWith('summaryToolResultLimits.') && wField === 'summaryToolResultLimits') return true
      if (field === 'summaryToolResultLimits' && wField.startsWith('summaryToolResultLimits.')) return true
    }
  }
  return false
}

/**
 * Validate a full compaction-basic config against Core's load-time rules.
 * Throws `PolicyValidationError` on a provable violation; records unevaluated
 * comparison positions into `deferred` when supplied.
 */
export function validatePolicyConfig(config: CompactConfig, deferred?: Map<string, number>): void {
  const fail = (message: string): never => {
    throw new PolicyValidationError(`compact-tool rejected the write: ${message}`)
  }
  const defer = (...positions: string[]): void => {
    if (deferred === undefined) return
    for (const position of positions) deferred.set(position, (deferred.get(position) ?? 0) + 1)
  }
  const concrete = (value: unknown): number | undefined =>
    typeof value === 'number' ? value : undefined

  for (const key of Object.keys(config)) {
    if (!TOP_CONFIG_KEYS.has(key)) fail(`unknown key "${key}"`)
  }

  const validatePolicyFields = (scope: Record<string, unknown>, name: string, posPrefix = 'g.'): void => {
    const ratio = (key: string): void => {
      const value = scope[key]
      if (value === undefined) return
      if (isJsExpr(value)) { defer(`${posPrefix}${key}`); return }
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
        fail(`${name}.${key} (${String(value)}) must be a number in (0, 1]`)
      }
    }
    const nonNegInt = (key: string, posKey = key): void => {
      const value = scope[key]
      if (value === undefined) return
      if (isJsExpr(value)) { defer(`${posPrefix}${posKey}`); return }
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        fail(`${name}.${posKey} (${String(value)}) must be a non-negative integer`)
      }
    }
    const posInt = (key: string, posKey = key): void => {
      const value = scope[key]
      if (value === undefined) return
      if (isJsExpr(value)) { defer(`${posPrefix}${posKey}`); return }
      if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
        fail(`${name}.${posKey} (${String(value)}) must be a positive integer`)
      }
    }
    const boolField = (key: string): void => {
      const value = scope[key]
      if (value === undefined) return
      if (isJsExpr(value)) { defer(`${posPrefix}${key}`); return }
      if (typeof value !== 'boolean') fail(`${name}.${key} (${String(value)}) must be a boolean`)
    }

    ratio('thresholdRatio')
    nonNegInt('headroomTokens')
    boolField('retainTail')
    ratio('retainRatio')
    nonNegInt('retainTokens')
    // Engine checks mutual exclusion per scope regardless of retainTail (config.ts L420).
    if (scope.retainRatio !== undefined && scope.retainTokens !== undefined) {
      fail(`${name}: retainRatio and retainTokens are mutually exclusive`)
    }
    ratio('quoteRatio')
    nonNegInt('quoteTokens')
    boolField('quoteBeforeSummary')
    boolField('includeFailedToolCalls')
    posInt('maxTokens')
    posInt('minSummaryTokens')
    nonNegInt('maxSummaryOmissions')
    nonNegInt('maxOverflowRetries')
    posInt('maxPressureFailures')

    const limits = scope.summaryToolResultLimits
    if (limits !== undefined) {
      if (isJsExpr(limits)) {
        defer(`${posPrefix}summaryToolResultLimits`)
      } else if (typeof limits !== 'object' || limits === null || Array.isArray(limits)) {
        fail(`${name}.summaryToolResultLimits must be an object`)
      } else {
        const rec = limits as Record<string, unknown>
        if (rec.thresholdChars !== undefined) {
          if (isJsExpr(rec.thresholdChars)) defer(`${posPrefix}summaryToolResultLimits.thresholdChars`)
          else if (typeof rec.thresholdChars !== 'number' || !Number.isInteger(rec.thresholdChars) || rec.thresholdChars <= 0) {
            fail(`${name}.summaryToolResultLimits.thresholdChars (${String(rec.thresholdChars)}) must be a positive integer`)
          }
        }
        for (const sub of ['headChars', 'tailChars'] as const) {
          const v = rec[sub]
          if (v === undefined) continue
          if (isJsExpr(v)) { defer(`${posPrefix}summaryToolResultLimits.${sub}`); continue }
          if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
            fail(`${name}.summaryToolResultLimits.${sub} (${String(v)}) must be a non-negative integer`)
          }
        }
      }
    }

    // summarization pair (unchanged in RC1; validated per scope without inheritance)
    const provider = scope.summarizationProvider
    const model = scope.summarizationModel
    if (provider !== undefined && typeof provider !== 'string' && !isJsExpr(provider)) {
      fail(`${name}.summarizationProvider must be a string`)
    }
    if (model !== undefined && typeof model !== 'string' && !isJsExpr(model)) {
      fail(`${name}.summarizationModel must be a string`)
    }
    if (provider === undefined && model === undefined) {
      // both absent
    } else if (provider === undefined || model === undefined) {
      fail(`${name}: summarizationProvider and summarizationModel must be set together as an empty or non-empty pair`)
    } else if (typeof provider === 'string' && typeof model === 'string'
      && (provider.length === 0) !== (model.length === 0)) {
      fail(`${name}: summarizationProvider and summarizationModel must be set together as an empty or non-empty pair`)
    } else if (isJsExpr(provider) || isJsExpr(model)) {
      defer(`${posPrefix}summarizationProvider`, `${posPrefix}summarizationModel`)
    }
  }

  validatePolicyFields(config as Record<string, unknown>, 'global')
  if (config.auto !== undefined && isJsExpr(config.auto)) defer('g.auto')
  else if (config.auto !== undefined && typeof config.auto !== 'boolean') fail('auto must be a boolean')

  /**
   * Trace an engine `??` fallback chain. A `!!js` marker is NOT a terminator:
   * Core's Loader evaluates expressions BEFORE `resolveConfig` runs, and an
   * expression can evaluate to `undefined`, in which case `??` falls through
   * to the next candidate. Only a concrete non-undefined literal terminates
   * the chain. `positions` therefore lists every source position whose write
   * can change or feed the resolved value.
   */
  const collectChain = (chain: Array<[string, unknown]>): { positions: string[]; hasMarker: boolean; value: unknown } => {
    const positions: string[] = []
    let hasMarker = false
    let value: unknown = undefined
    for (const [position, v] of chain) {
      positions.push(position)
      if (v === undefined) continue
      if (isJsExpr(v)) { hasMarker = true; continue }
      value = v
      break
    }
    return { positions, hasMarker, value }
  }

  // ── global maxTokens chain: maxTokens ?? headroomTokens ?? 65536 ──────────
  const globalMaxChain = collectChain([['g.maxTokens', config.maxTokens], ['g.headroomTokens', config.headroomTokens]])
  let globalMaxValue: number | undefined = 65_536
  if (globalMaxChain.hasMarker) {
    globalMaxValue = undefined
    defer(...globalMaxChain.positions)
  } else if (globalMaxChain.value !== undefined) {
    const v = globalMaxChain.value
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
      fail(`maxTokens (explicit or backfilled from headroomTokens) resolves to ${String(v)}, which is not a positive integer — headroomTokens: 0 is a trap because the engine uses it as the maxTokens fallback`)
    }
    globalMaxValue = v as number
  }

  // minSummaryTokens <= resolved maxTokens (Core config.ts L352-360). An absent
  // configured value resolves to min(16384, maxTokens), which never exceeds max.
  const checkMinChain = (
    name: string,
    minChain: { positions: string[]; hasMarker: boolean; value: unknown },
    maxValue: number | undefined,
    maxPositions: string[],
  ): void => {
    if (minChain.hasMarker || minChain.value === undefined) {
      // Either the min value itself can evaluate to anything (including undefined),
      // or no explicit min is set (resolved min = min(16384, max) is always valid).
      // Only defer in the hasMarker case; an absent explicit min is structurally safe.
      if (minChain.hasMarker) defer(...minChain.positions, ...maxPositions)
      return
    }
    const minValue = minChain.value
    if (maxValue === undefined) {
      defer(...minChain.positions, ...maxPositions)
      return
    }
    if (typeof minValue === 'number' && minValue > maxValue) {
      fail(`${name}.minSummaryTokens (${minValue}) must not exceed maxTokens (${maxValue})`)
    }
  }
  const globalMinChain = collectChain([['g.minSummaryTokens', config.minSummaryTokens]])
  checkMinChain('global', globalMinChain, globalMaxValue, globalMaxChain.positions)

  // ── summaryToolResultLimits merge + fit (Core config.ts L487-503) ─────────
  interface LimitSlot { value: unknown; positions: string[] }
  type ResolvedLimitSlots = { thresholdChars: LimitSlot; headChars: LimitSlot; tailChars: LimitSlot }

  const defaultLimitSlots = (posPrefix: string): ResolvedLimitSlots => ({
    thresholdChars: { value: SUMMARY_LIMIT_DEFAULTS.thresholdChars, positions: [`${posPrefix}summaryToolResultLimits.thresholdChars`] },
    headChars: { value: SUMMARY_LIMIT_DEFAULTS.headChars, positions: [`${posPrefix}summaryToolResultLimits.headChars`] },
    tailChars: { value: SUMMARY_LIMIT_DEFAULTS.tailChars, positions: [`${posPrefix}summaryToolResultLimits.tailChars`] },
  })

  const mergeLimitSlots = (
    raw: unknown,
    base: ResolvedLimitSlots,
    posPrefix: string,
  ): ResolvedLimitSlots => {
    const ownWholePos = `${posPrefix}summaryToolResultLimits`
    if (isJsExpr(raw)) {
      // Whole-object marker evaluates to an override object (or undefined):
      // any leaf may come from the marker OR fall through to base.
      return {
        thresholdChars: { value: raw, positions: [ownWholePos, ...base.thresholdChars.positions] },
        headChars: { value: raw, positions: [ownWholePos, ...base.headChars.positions] },
        tailChars: { value: raw, positions: [ownWholePos, ...base.tailChars.positions] },
      }
    }
    if (!isPlainRecord(raw)) return base
    const rec = raw as Record<string, unknown>
    const pick = (sub: 'thresholdChars' | 'headChars' | 'tailChars'): LimitSlot => {
      const v = rec[sub]
      if (v === undefined) return base[sub]
      const leafPos = `${posPrefix}summaryToolResultLimits.${sub}`
      if (isJsExpr(v)) {
        // Leaf marker may evaluate to undefined and fall back to base[sub].
        return { value: v, positions: [leafPos, ...base[sub].positions] }
      }
      return { value: v, positions: [leafPos] }
    }
    return { thresholdChars: pick('thresholdChars'), headChars: pick('headChars'), tailChars: pick('tailChars') }
  }

  const assertLimitSlotsFit = (name: string, slots: ResolvedLimitSlots): void => {
    const { thresholdChars, headChars, tailChars } = slots
    const t = concrete(thresholdChars.value)
    const h = concrete(headChars.value)
    const tail = concrete(tailChars.value)
    if (t === undefined || h === undefined || tail === undefined) {
      defer(...thresholdChars.positions, ...headChars.positions, ...tailChars.positions)
      return
    }
    const kept = h + PRUNE_MARKER_CHARS + tail
    if (kept > t) {
      fail(`${name}.summaryToolResultLimits: headChars + marker + tailChars (${kept}) must be at most thresholdChars (${t})`)
    }
  }

  const globalLimitSlots = mergeLimitSlots(
    config.summaryToolResultLimits,
    defaultLimitSlots('g.'),
    'g.',
  )
  assertLimitSlotsFit('global', globalLimitSlots)

  // ── ratio retention check (ONLY when effective retainTail is true) ────────
  // Mirrors Core resolveRetention `retainTokens ?? retainRatio ?? fallback`:
  // a `retainTokens` marker may evaluate to undefined and fall through into
  // ratio mode, so fixed-mode exemption only applies when NO marker precedes
  // or matches a concrete retainTokens literal.
  const traceRetention = (chain: Array<[string, unknown]>): { positions: string[]; hasMarker: boolean; kind: 'tokens' | 'ratio' | 'default'; ratio: number | undefined } => {
    const positions: string[] = []
    let hasMarker = false
    for (const [position, v] of chain) {
      positions.push(position)
      if (v === undefined) continue
      if (isJsExpr(v)) { hasMarker = true; continue }
      // Concrete literal terminates the chain; kind comes from which key it is.
      return { positions, hasMarker, kind: position.endsWith('retainTokens') ? 'tokens' : 'ratio', ratio: position.endsWith('retainRatio') ? concrete(v) : undefined }
    }
    return { positions, hasMarker, kind: 'default', ratio: DEFAULTS.retainRatio }
  }

  const checkRatioRetention = (
    thresholdVal: number | undefined,
    thresholdPos: string,
    retention: { positions: string[]; hasMarker: boolean; kind: 'tokens' | 'ratio' | 'default'; ratio: number | undefined },
    name: string,
    enforce: boolean,
    extraPositions: string[],
  ): void => {
    if (!retention.hasMarker && retention.kind === 'tokens') return // proven fixed-token mode
    if (retention.hasMarker || thresholdVal === undefined || retention.ratio === undefined || !enforce) {
      defer(thresholdPos, ...retention.positions, ...extraPositions)
      return
    }
    if (retention.ratio >= thresholdVal) {
      fail(`${name}: retainRatio (${retention.ratio}) must be less than the resolved thresholdRatio (${thresholdVal})`)
    }
  }

  const globalThreshold = concrete(config.thresholdRatio) ?? (isJsExpr(config.thresholdRatio) ? undefined : DEFAULTS.thresholdRatio)
  const globalThresholdPos = 'g.thresholdRatio'
  const globalRetentionChain = traceRetention([['g.retainTokens', config.retainTokens], ['g.retainRatio', config.retainRatio]])
  if (config.retainTail === true) {
    checkRatioRetention(globalThreshold, globalThresholdPos, globalRetentionChain, 'global', true, [])
  } else if (isJsExpr(config.retainTail)) {
    defer('g.retainTail')
    checkRatioRetention(globalThreshold, globalThresholdPos, globalRetentionChain, 'global', false, ['g.retainTail'])
  }

  // ── modelPolicies ─────────────────────────────────────────────────────────
  const policies = config.modelPolicies
  if (policies !== undefined && isJsExpr(policies)) {
    defer(
      'g.modelPolicies',
      'g.thresholdRatio', 'g.retainTail', 'g.retainRatio', 'g.retainTokens',
      'g.maxTokens', 'g.headroomTokens', 'g.minSummaryTokens', 'g.summaryToolResultLimits',
    )
  } else if (policies !== undefined) {
    if (!Array.isArray(policies)) fail('modelPolicies must be an array')
    const seen = new Set<string>()
    for (const [index, source] of (policies as unknown[]).entries()) {
      const name = `modelPolicies[${index}]`
      if (typeof source !== 'object' || source === null || Array.isArray(source)) fail(`${name} must be an object`)
      const row = source as Record<string, unknown>
      for (const key of Object.keys(row)) {
        if (!ROW_CONFIG_KEYS.has(key)) fail(`${name}: unknown key "${key}"`)
      }
      const providerIsExpr = isJsExpr(row.provider)
      const modelIsExpr = isJsExpr(row.model)
      if (!providerIsExpr && (typeof row.provider !== 'string' || row.provider === '')) {
        fail(`${name}.provider must be a non-empty string`)
      }
      if (!modelIsExpr && (typeof row.model !== 'string' || row.model === '')) {
        fail(`${name}.model must be a non-empty string`)
      }
      if (!providerIsExpr && !modelIsExpr && typeof row.provider === 'string' && typeof row.model === 'string') {
        const key = `${row.provider}\u0000${row.model}`
        if (seen.has(key)) fail(`duplicate model policy for ${row.provider}/${row.model}`)
        seen.add(key)
      } else {
        defer('r.provider', 'r.model')
      }
      const rowPrefix = typeof row.provider === 'string' && typeof row.model === 'string'
        ? `row:${row.provider}\u0000${row.model}:`
        : 'r:'
      const rowPos = (key: string): string => `${rowPrefix}${key}`
      validatePolicyFields(row, name, rowPrefix)

      // Effective row maxTokens `??` chain (Core config.ts L110, L123-129, L141):
      // row.max ?? global.max ?? row.headroom ?? global.headroom ?? 65536.
      const rowMaxChain = collectChain([
        [rowPos('maxTokens'), row.maxTokens],
        ['g.maxTokens', config.maxTokens],
        [rowPos('headroomTokens'), row.headroomTokens],
        ['g.headroomTokens', config.headroomTokens],
      ])
      let rowMaxValue: number | undefined = 65_536
      if (rowMaxChain.hasMarker) {
        rowMaxValue = undefined
        defer(...rowMaxChain.positions)
      } else if (rowMaxChain.value !== undefined) {
        const v = rowMaxChain.value
        if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
          fail(`${name}.maxTokens (explicit or from headroomTokens) resolves to ${String(v)}, which is not a positive integer`)
        }
        rowMaxValue = v as number
      }

      // Row minSummaryTokens reads the RAW global minSummaryTokens (row.min ?? global.rawMin).
      const rowMinChain = collectChain([
        [rowPos('minSummaryTokens'), row.minSummaryTokens],
        ['g.minSummaryTokens', config.minSummaryTokens],
      ])
      checkMinChain(name, rowMinChain, rowMaxValue, rowMaxChain.positions)

      const rowLimitSlots = mergeLimitSlots(row.summaryToolResultLimits, globalLimitSlots, rowPrefix)
      assertLimitSlotsFit(name, rowLimitSlots)

      const rowThreshold = isJsExpr(row.thresholdRatio)
        ? undefined
        : (concrete(row.thresholdRatio) ?? globalThreshold)
      const rowThresholdPos = row.thresholdRatio !== undefined ? rowPos('thresholdRatio') : 'g.thresholdRatio'
      const rowRetentionChain = traceRetention([
        [rowPos('retainTokens'), row.retainTokens],
        [rowPos('retainRatio'), row.retainRatio],
        ['g.retainTokens', config.retainTokens],
        ['g.retainRatio', config.retainRatio],
      ])
      const label = `${name} (${String(row.provider)}/${String(row.model)})`
      if (row.retainTail !== undefined) {
        if (isJsExpr(row.retainTail)) {
          defer(rowPos('retainTail'))
          checkRatioRetention(rowThreshold, rowThresholdPos, rowRetentionChain, label, false, [rowPos('retainTail')])
        } else if (row.retainTail === true) {
          checkRatioRetention(rowThreshold, rowThresholdPos, rowRetentionChain, label, true, [])
        }
      } else if (config.retainTail === true) {
        checkRatioRetention(rowThreshold, rowThresholdPos, rowRetentionChain, label, true, [])
      } else if (isJsExpr(config.retainTail)) {
        defer('g.retainTail')
        checkRatioRetention(rowThreshold, rowThresholdPos, rowRetentionChain, label, false, ['g.retainTail'])
      }
    }
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !isJsExpr(value)
}
