/**
 * The shared policy field editor for Core 0.4.0-alpha.2+ (`compaction-basic`).
 *
 * All displayed numbers come from `mergePolicy(rawGlobal, rawRow)` — never from
 * `own ?? base` on an already-default-filled object, because `maxTokens` and
 * `minSummaryTokens` have dynamic backfill chains. Every candidate write
 * (slider drag, numeric input, inherit toggle, materialize) passes through
 * `isCandidateAllowed` BEFORE touching the optimistic draft or the debounced
 * queue: the shared load-time `validatePolicyConfig` plus `runtimeBudgetCheck`
 * on the route's `modelInfo` context window. That handles non-contiguous valid
 * ranges (where `minSummaryTokens` defaults scale with `maxTokens`) without
 * letting an illegal value reach Host or disk.
 */

import { useState } from 'react'
import { btn, Check, Select, SliderField, hintText, row, labelCell, numInput } from './controls.tsx'
import type { Translator } from './hooks.js'
import { clearViolatesRuntimeInvariant, formatTokens, policyCandidateAllowed, ratioSliderBounds, tokenSliderBounds } from './format.js'
import { summarizationIssue } from './health.js'
import { setReserveTokens } from './preview.js'
import {
  isJsExpr,
  mergePolicy,
  type CatalogResult,
  type CompactConfig,
  type MergedPolicy,
  type ModelPolicyConfig,
  type PolicyFields,
} from '../shared.js'

export interface PolicyEditorProps {
  /** Raw explicit config of the scope being edited (global row, or model row). */
  config: CompactConfig
  /** Raw explicit GLOBAL config (never a resolved `base` MergedPolicy). */
  globalConfig: CompactConfig
  /** true ⇒ per-field inherit checkboxes (per-model policy row). */
  override: boolean
  catalog: CatalogResult | null
  t: Translator
  /** Patch one field; value null clears it (override mode → inherit). */
  onField(key: keyof PolicyFields, value: unknown | null): void
  /** Patch several keys in ONE wire write (summarization pair, retain exclusivity). */
  onFields(patch: Record<string, unknown>): void
  /** Target route's context window from `modelInfo` (never `contextPressure`). */
  contextWindow?: number | undefined
  /** Shared reserve estimate (tokens) — used only for `retainTail` ratio mode. */
  reserveTokens?: number | undefined
  /** Raw override row of the previewed route (global editor previews a route). */
  routeOverride?: ModelPolicyConfig | null
  /** True while `modelInfo` for the target window is still loading. */
  capsPending?: boolean | undefined
}

interface FieldDef {
  key: keyof PolicyFields
  label: string
  hint?: string
  min: number
  max: number
  step: number
  format?: ((v: number) => string) | undefined
}

const RATIO_FORMAT = (v: number) => `${Math.round(v * 100)}%`
const INT_FORMAT = (v: number) => String(v)

const FIELD_DEFS: Record<string, FieldDef> = {
  thresholdRatio: { key: 'thresholdRatio', label: 'f.thresholdRatio', hint: 'f.thresholdRatio.hint', min: 0.4, max: 0.95, step: 0.01, format: RATIO_FORMAT },
  headroomTokens: { key: 'headroomTokens', label: 'f.headroomTokens', hint: 'f.headroomTokens.hint', min: 1024, max: 262144, step: 1024 },
  retainRatio: { key: 'retainRatio', label: 'f.retainRatio', hint: 'f.retainRatio.hint', min: 0.02, max: 0.6, step: 0.01, format: RATIO_FORMAT },
  retainTokens: { key: 'retainTokens', label: 'f.retainTokens', hint: 'f.retainTokens.hint', min: 1024, max: 131072, step: 1024 },
  quoteRatio: { key: 'quoteRatio', label: 'f.quoteRatio', hint: 'f.quoteRatio.hint', min: 0.01, max: 0.6, step: 0.01, format: RATIO_FORMAT },
  quoteTokens: { key: 'quoteTokens', label: 'f.quoteTokens', hint: 'f.quoteTokens.hint', min: 0, max: 131072, step: 1024 },
  maxTokens: { key: 'maxTokens', label: 'f.maxTokens', hint: 'f.maxTokens.hint', min: 1024, max: 262144, step: 1024 },
  minSummaryTokens: { key: 'minSummaryTokens', label: 'f.minSummaryTokens', hint: 'f.minSummaryTokens.hint', min: 1024, max: 262144, step: 1024 },
  maxSummaryOmissions: { key: 'maxSummaryOmissions', label: 'f.maxSummaryOmissions', hint: 'f.maxSummaryOmissions.hint', min: 0, max: 20, step: 1, format: INT_FORMAT },
  maxPressureFailures: { key: 'maxPressureFailures', label: 'f.maxPressureFailures', hint: 'f.maxPressureFailures.hint', min: 1, max: 10, step: 1, format: INT_FORMAT },
  maxOverflowRetries: { key: 'maxOverflowRetries', label: 'f.maxOverflowRetries', hint: 'f.maxOverflowRetries.hint', min: 0, max: 5, step: 1, format: INT_FORMAT },
}

export function PolicyEditor(props: PolicyEditorProps): JSX.Element {
  const { config, globalConfig, override, t } = props
  const reserve = props.reserveTokens ?? 8192
  const configRow = override ? (config as ModelPolicyConfig) : null
  /** Effective values of THIS scope (for display + inherit materialization). */
  const scopeMerged: MergedPolicy = mergePolicy(globalConfig, configRow)
  /** Effective values on the PREVIEWED/EDITED route (for token bounds display). */
  const budgetMerged: MergedPolicy = mergePolicy(globalConfig, override ? configRow : (props.routeOverride ?? null))
  const bounds = ratioSliderBounds(globalConfig, configRow ?? undefined)
  const tokenBounds = tokenSliderBounds(
    props.contextWindow,
    reserve,
    budgetMerged.thresholdRatio,
    budgetMerged.headroomTokens,
    scopeMerged.retainTokens !== undefined ? { retainTokens: scopeMerged.retainTokens } : { retainRatio: scopeMerged.retainRatio ?? 0.16 },
    budgetMerged.retainTail,
  )
  const [blockedHint, setBlockedHint] = useState(false)

  /** Shared with Dock quick sliders: static load rules + target-window runtime budget. */
  const isCandidateAllowed = (patch: Record<string, unknown>): boolean =>
    policyCandidateAllowed({
      override,
      globalRaw: override ? globalConfig : config,
      row: config as ModelPolicyConfig,
      patch,
      contextWindow: props.contextWindow,
      reserveTokens: reserve,
      ...(props.routeOverride === undefined ? {} : { routeOverride: props.routeOverride }),
    })

  const submit = (patch: Record<string, unknown>): boolean => {
    if (props.capsPending === true) return false
    if (!isCandidateAllowed(patch)) {
      setBlockedHint(true)
      return false
    }
    setBlockedHint(false)
    props.onFields(patch)
    return true
  }

  const writeField = (key: keyof PolicyFields, value: unknown): void => {
    if (key === 'retainRatio') submit({ retainRatio: value, retainTokens: null })
    else if (key === 'retainTokens') submit({ retainTokens: value, retainRatio: null })
    else submit({ [key]: value })
  }

  const clearField = (key: keyof PolicyFields): void => {
    if (key === 'summarizationProvider' || key === 'summarizationModel') {
      submit({ summarizationProvider: null, summarizationModel: null })
    } else {
      submit({ [key]: null })
    }
  }

  const inheritToggle = (key: keyof PolicyFields): JSX.Element | undefined => {
    if (!override) return undefined
    const inherited = config[key] === undefined
    return (
      <Check
        checked={inherited}
        disabled={props.capsPending === true}
        label={t('f.inheritField')}
        onChange={(inherit) => {
          if (inherit) {
            const candidatePatch: Record<string, unknown> =
              key === 'summarizationProvider' || key === 'summarizationModel'
                ? { summarizationProvider: null, summarizationModel: null }
                : { [key]: null }
            if (clearViolatesRuntimeInvariant(props.contextWindow, reserve, key, config as ModelPolicyConfig, globalConfig)) {
              setBlockedHint(true)
              return
            }
            if (!isCandidateAllowed(candidatePatch)) {
              setBlockedHint(true)
              return
            }
            setBlockedHint(false)
            clearField(key)
            return
          }
          // Materialize the CURRENT effective value of this field (booleans
          // stay boolean, objects stay objects, numbers stay numbers).
          if (key === 'retainTail' || key === 'quoteBeforeSummary' || key === 'includeFailedToolCalls') {
            writeField(key, scopeMerged[key])
          } else if (key === 'summaryToolResultLimits') {
            writeField(key, { ...scopeMerged.summaryToolResultLimits })
          } else if (key === 'summarizationProvider' || key === 'summarizationModel') {
            submit({
              summarizationProvider: scopeMerged.summarizationProvider,
              summarizationModel: scopeMerged.summarizationModel,
            })
          } else {
            const current = scopeMerged[key as keyof MergedPolicy]
            writeField(key, typeof current === 'number' ? current : 0)
          }
        }}
      />
    )
  }

  const renderSlider = (key: keyof PolicyFields): JSX.Element => {
    const field = FIELD_DEFS[key]!
    const min = key === 'retainRatio' ? bounds.retainMin
      : key === 'thresholdRatio' ? bounds.thresholdMin : field.min
    let max = key === 'retainRatio' ? bounds.retainMax
      : key === 'thresholdRatio' ? bounds.thresholdMax : field.max
    if (key === 'retainTokens' && tokenBounds.retainTokensMax !== undefined) {
      max = Math.max(0, Math.min(max, tokenBounds.retainTokensMax))
    } else if (key === 'headroomTokens' && tokenBounds.headroomTokensMax !== undefined) {
      max = Math.max(0, Math.min(max, tokenBounds.headroomTokensMax))
    }
    const rawEffective = scopeMerged[key as keyof MergedPolicy]
    const effective = typeof rawEffective === 'number' ? rawEffective : 0
    const value = Math.min(max, effective)
    const dimmed = (override && config[key] === undefined)
      || (key === 'retainRatio' && scopeMerged.retainTokens !== undefined)
      || (key === 'retainTokens' && scopeMerged.retainTokens === undefined)
    return (
      <SliderField
        key={key}
        label={t(field.label)}
        hint={field.hint === undefined ? undefined : t(field.hint)}
        value={value}
        min={Math.min(min, max)}
        max={max}
        step={key === 'retainRatio' || key === 'thresholdRatio' || key === 'quoteRatio' ? Math.min(field.step, max) : field.step}
        format={field.format}
        dimmed={dimmed}
        disabled={props.capsPending === true}
        onChange={v => { writeField(key, v) }}
        extra={inheritToggle(key)}
      />
    )
  }

  const renderBool = (key: 'retainTail' | 'quoteBeforeSummary' | 'includeFailedToolCalls'): JSX.Element => (
    <div key={key} style={{ margin: '4px 0 8px' }}>
      <div style={row}>
        <span style={labelCell}>{t(`f.${key}`)}</span>
        <Check
          checked={scopeMerged[key]}
          disabled={props.capsPending === true}
          onChange={v => { writeField(key, v) }}
        />
        {inheritToggle(key)}
      </div>
      <div style={hintText}>{t(`f.${key}.hint`)}</div>
    </div>
  )

  const limits = scopeMerged.summaryToolResultLimits

  const providerOptions = (props.catalog?.providers ?? []).map(p => ({ value: p.id, label: p.name }))
  const summarizationProvider = override && config.summarizationProvider === undefined
    ? scopeMerged.summarizationProvider
    : (typeof config.summarizationProvider === 'string' ? config.summarizationProvider : '')
  const summarizationModel = override && config.summarizationModel === undefined
    ? scopeMerged.summarizationModel
    : (typeof config.summarizationModel === 'string' ? config.summarizationModel : '')
  const summarizationModels = summarizationProvider === ''
    ? []
    : (props.catalog?.models[summarizationProvider] ?? [])
  const modelOptions = summarizationModels.map(m => ({ value: m.model, label: m.name }))

  const summarizationDisabled = (override && config.summarizationProvider === undefined && config.summarizationModel === undefined)
    || props.capsPending === true

  const setSummarization = (provider: string, model: string): void => {
    const useDefault = provider === '' || model === ''
    submit({
      summarizationProvider: useDefault ? (override ? '' : null) : provider,
      summarizationModel: useDefault ? (override ? '' : null) : model,
    })
  }

  const routeIssue = summarizationIssue({ summarizationProvider, summarizationModel }, props.catalog)

  return (
    <div>
      {blockedHint && (
        <div style={{ color: '#e0af68', fontSize: 11, padding: '4px 8px', margin: '4px 0', border: '1px solid rgba(224,175,104,0.4)', borderRadius: 4 }}>
          {t('f.candidateBlocked')}
        </div>
      )}
      {renderSlider('thresholdRatio')}
      {renderSlider('headroomTokens')}

      <div style={{ borderTop: '1px solid rgba(127,127,127,0.15)', margin: '10px 0 6px', paddingTop: 8 }}>
        {renderBool('retainTail')}
      </div>

      {scopeMerged.retainTail ? (
        <>
          {renderSlider('retainRatio')}
          {renderSlider('retainTokens')}
          {scopeMerged.retainTokens === undefined && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '2px 0 8px' }}>
              <ReserveField value={reserve} t={t} onChange={setReserveTokens} />
            </div>
          )}
        </>
      ) : (
        <>
          {renderSlider('quoteRatio')}
          {renderSlider('quoteTokens')}
          {renderBool('quoteBeforeSummary')}
          {renderBool('includeFailedToolCalls')}
        </>
      )}

      {renderSlider('maxTokens')}
      {renderSlider('minSummaryTokens')}
      {renderSlider('maxPressureFailures')}
      {renderSlider('maxSummaryOmissions')}
      {renderSlider('maxOverflowRetries')}

      <div style={{ borderTop: '1px solid rgba(127,127,127,0.15)', margin: '10px 0 8px', paddingTop: 8 }}>
        <div style={row}>
          <span style={labelCell}>{t('f.limitsGroup')}</span>
          {override && inheritToggle('summaryToolResultLimits')}
        </div>
        <div style={hintText}>{t('f.limitsGroup.hint')}</div>
        {isJsExpr(config.summaryToolResultLimits) && (
          <div style={{ ...hintText, color: '#e0af68', opacity: 0.9 }}>{t('f.limitsExpressionLocked')}</div>
        )}
        {renderLimitInput('thresholdChars', limits.thresholdChars, 1, 65536)}
        {renderLimitInput('headChars', limits.headChars, 0, 32768)}
        {renderLimitInput('tailChars', limits.tailChars, 0, 32768)}
      </div>

      <div style={{ marginTop: 10 }}>
        <div style={row}>
          <span style={labelCell}>{t('f.summarization')}</span>
          <Select
            value={summarizationProvider}
            placeholder={t('select.provider')}
            options={providerOptions}
            disabled={summarizationDisabled}
            onChange={v => {
              if (v === '') {
                setSummarization('', '')
              } else {
                const first = (props.catalog?.models[v] ?? [])[0]?.model
                if (first === undefined) setSummarization('', '')
                else setSummarization(v, first)
              }
            }}
          />
          <Select
            value={summarizationModel}
            placeholder={t('select.model')}
            options={modelOptions}
            disabled={summarizationDisabled || summarizationProvider === ''}
            onChange={v => { v === '' ? setSummarization('', '') : setSummarization(summarizationProvider, v) }}
          />
          {inheritToggle('summarizationProvider')}
        </div>
        <div style={hintText}>{t('f.summarization.hint')}</div>
        {routeIssue !== null && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 160, marginTop: 2, fontSize: 11, color: '#e0af68' }}>
            <span style={{ flex: 1 }}>
              {routeIssue.kind === 'provider-missing'
                ? t('health.providerMissing', { provider: routeIssue.provider })
                : t('health.modelMissing', { provider: routeIssue.provider, model: routeIssue.model })}
            </span>
            <button
              type="button"
              style={{ ...btn, fontSize: 11, padding: '1px 8px', borderColor: '#e0af68', color: '#e0af68', flexShrink: 0 }}
              onClick={() => { setSummarization('', '') }}
            >{t('health.clear')}</button>
          </div>
        )}
      </div>
    </div>
  )

  function renderLimitInput(sub: 'thresholdChars' | 'headChars' | 'tailChars', value: number, min: number, max: number): JSX.Element {
    return (
      <div key={sub} style={row}>
        <span style={labelCell}>{t(`f.${sub}`)}</span>
        <LimitNumberInput
          value={value}
          min={min}
          max={max}
          disabled={props.capsPending === true || isJsExpr(config.summaryToolResultLimits)}
          onCommit={next => { submit({ summaryToolResultLimits: { [sub]: next } }) }}
        />
      </div>
    )
  }
}

/** Numeric-only input that clamps on blur/Enter and never writes on an unedited blur. */
export function LimitNumberInput(props: { value: number; min: number; max: number; disabled?: boolean; onCommit(v: number): void }): JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const commit = (raw: string): void => {
    if (text === null) return // not edited: blur or Enter alone must never write
    setText(null)
    if (props.disabled === true || raw === '') return
    const n = Number(raw)
    if (!Number.isFinite(n) || !Number.isInteger(n)) return
    const clamped = Math.min(props.max, Math.max(props.min, n))
    if (clamped !== props.value) props.onCommit(clamped)
  }
  return (
    <input
      type="number"
      style={numInput}
      min={props.min}
      max={props.max}
      step={64}
      value={text ?? props.value}
      disabled={props.disabled}
      onChange={event => {
        if (props.disabled === true) return
        const raw = event.target.value
        setText(raw)
        if (raw === '') return
        const n = Number(raw)
        if (Number.isInteger(n) && n >= props.min && n <= props.max && n !== props.value) props.onCommit(n)
      }}
      onBlur={event => commit(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') commit(event.currentTarget.value)
        else if (event.key === 'Escape') setText(null)
      }}
    />
  )
}

/** Reserve estimate control (only meaningful for `retainTail` ratio budgets). */
export function ReserveField(props: { value: number; t: Translator; onChange(v: number): void }): JSX.Element {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, opacity: 0.85 }}>
      <span>{props.t('bar.reserveField')}</span>
      <input
        type="number"
        style={{ ...numInput, width: 76 }}
        min={0}
        step={1024}
        value={props.value}
        onChange={event => {
          if (event.target.value === '') return
          const next = Number(event.target.value)
          if (Number.isFinite(next) && next >= 0) props.onChange(next)
        }}
      />
      <span style={{ opacity: 0.6 }}>{formatTokens(props.value)}</span>
    </span>
  )
}
