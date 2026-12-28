/**
 * The compaction budget bar: one horizontal track the width of the context
 * window, drawn like the composer context-pressure widget — colored segments
 * for the live usage breakdown when a session supplies it, a filled "usable
 * budget" area up to the trigger marker otherwise. Markers ride the bar:
 * the compaction trigger, the headroom shade at the tail, and either the
 * verbatim-tail budget (`retainTail: true`) or the recent-dialogue quote cap
 * (default quote mode). A diamond shows live projected pressure.
 */

import type { CSSProperties } from 'react'
import { DEFAULTS, type MergedPolicy } from '../shared.js'
import { formatTokens, quoteTokens, retainTokens as retainOf, thresholdTokens as thresholdOf } from './format.js'
import type { Translator } from './hooks.js'

export interface LiveBreakdown {
  /** contextPressure.pressureTokens — measured prompt pressure. */
  pressureTokens?: number | undefined
  /** contextPressure.projectedTokens — next-turn projection. */
  projectedTokens?: number | undefined
  /** contextPressure.contextWindow — the session's measured window. */
  contextWindow?: number | undefined
  /** contextBreakdown buckets (heuristic; proportions only). */
  systemTokens?: number | undefined
  toolsTokens?: number | undefined
  messageTokens?: number | undefined
}

export interface BudgetBarProps {
  contextWindow: number
  /** Fully resolved policy for the previewed route (`mergePolicy(rawGlobal, rawOverride)`). */
  policy: MergedPolicy
  /** Assumed per-request output reservation (only used in retainTail ratio mode). */
  reserveTokens: number
  live?: LiveBreakdown | undefined
  t: Translator
}

const TRACK_HEIGHT = 14
const SEG_COLORS = {
  system: '#7aa2f7',
  tools: '#bb9af7',
  messages: '#73daca',
  budget: 'rgba(122, 162, 247, 0.28)',
  headroom: 'rgba(255, 255, 255, 0.08)',
} as const

export function BudgetBar(props: BudgetBarProps): JSX.Element {
  const { contextWindow: W, policy, t } = props
  const threshold = thresholdOf(W, policy.thresholdRatio, policy.headroomTokens)
  const retain = policy.retainTail
    ? retainOf(W, props.reserveTokens, policy.retainRatio ?? DEFAULTS.retainRatio, policy.retainTokens)
    : 0
  const quote = quoteTokens(W, policy.retainTail, policy.quoteRatio, policy.quoteTokens)
  const live = props.live
  const used = live?.pressureTokens ?? 0
  const projected = live?.projectedTokens ?? used

  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / W) * 100)).toFixed(3)}%`

  // Live: colored breakdown scaled to `used`; idle: plain budget fill to the trigger.
  const breakdownTotal = (live?.systemTokens ?? 0) + (live?.toolsTokens ?? 0) + (live?.messageTokens ?? 0)
  const segments: Array<{ key: string; color: string; width: number }> =
    live !== undefined && used > 0 && breakdownTotal > 0
      ? [
        { key: 'system', color: SEG_COLORS.system, width: used * (live.systemTokens ?? 0) / breakdownTotal },
        { key: 'tools', color: SEG_COLORS.tools, width: used * (live.toolsTokens ?? 0) / breakdownTotal },
        { key: 'messages', color: SEG_COLORS.messages, width: used * (live.messageTokens ?? 0) / breakdownTotal },
      ].filter(segment => segment.width > 0)
      : [{ key: 'budget', color: SEG_COLORS.budget, width: Math.max(0, threshold) }]

  const track: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: TRACK_HEIGHT,
    borderRadius: 4,
    overflow: 'visible',
    background: 'rgba(127, 127, 127, 0.12)',
    display: 'flex',
  }

  const marker = (left: number, color: string, label: string, below: boolean): JSX.Element => (
    <div
      key={label}
      title={`${label}: ${formatTokens(left)}`}
      style={{
        position: 'absolute',
        left: pct(left),
        top: below ? TRACK_HEIGHT : -2,
        transform: 'translateX(-50%)',
        width: 0,
        height: 0,
        borderLeft: '5px solid transparent',
        borderRight: '5px solid transparent',
        ...(below
          ? { borderTop: `5px solid ${color}` }
          : { borderBottom: `5px solid ${color}` }),
      }}
    />
  )

  const legendRow = (label: string, value: string, color?: string): JSX.Element => (
    <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 12 }}>
      {color !== undefined && <span style={{ width: 8, height: 8, borderRadius: 2, background: color, display: 'inline-block' }} />}
      <span style={{ opacity: 0.75 }}>{label}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </span>
  )

  const freeToHeadroom = W - props.policy.headroomTokens - used
  const actualTriggerPct = W > 0 ? ((threshold / W) * 100).toFixed(1) : '0.0'

  return (
    <div style={{ padding: '10px 6px 4px' }}>
      <div style={track} role="img" aria-label={`${formatTokens(used)} / ${formatTokens(W)}`}>
        {segments.map(segment => (
          <div
            key={segment.key}
            style={{
              width: pct(segment.width),
              height: '100%',
              background: segment.color,
              minWidth: segment.width > 0 ? 1 : 0,
            }}
          />
        ))}
        {/* headroom shade at the window tail (trigger = min(W*ratio, W-headroom)) */}
        <div style={{
          position: 'absolute',
          right: 0,
          width: pct(policy.headroomTokens),
          height: '100%',
          background: SEG_COLORS.headroom,
          pointerEvents: 'none',
        }} />
        {threshold > 0 && marker(threshold, '#e0af68', `▲ ${t('bar.threshold')} ${formatTokens(threshold)}`, false)}
        {retain > 0 && marker(retain, '#9ece6a', `▼ ${t('bar.retain')} ${formatTokens(retain)}`, true)}
        {quote > 0 && marker(quote, '#9ece6a', `▼ ${t('bar.quote')} ${formatTokens(quote)}`, true)}
        {live !== undefined && projected > 0 && (
          <div
            title={`${t('bar.projected')}: ${formatTokens(projected)}`}
            style={{
              position: 'absolute',
              left: pct(projected),
              top: -7,
              transform: 'translateX(-50%) rotate(45deg)',
              width: 7,
              height: 7,
              background: '#ff9e64',
              border: '1px solid rgba(0,0,0,0.4)',
            }}
          />
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, fontSize: 11, marginTop: 10, lineHeight: 1.7 }}>
        {legendRow(t('bar.window'), formatTokens(W))}
        {live !== undefined
          ? <>
            {legendRow(t('bar.seg.system'), formatTokens(live.systemTokens ?? 0), SEG_COLORS.system)}
            {legendRow(t('bar.seg.tools'), formatTokens(live.toolsTokens ?? 0), SEG_COLORS.tools)}
            {legendRow(t('bar.seg.messages'), formatTokens(live.messageTokens ?? 0), SEG_COLORS.messages)}
            {legendRow(t('bar.live'), formatTokens(used))}
            {legendRow(t('bar.projected'), formatTokens(projected), '#ff9e64')}
            {legendRow(t('bar.seg.free'), formatTokens(Math.max(0, freeToHeadroom)))}
          </>
          : legendRow(t('bar.used'), `0 → ${formatTokens(threshold)}`)}
        {legendRow(t('bar.threshold'), `${formatTokens(threshold)} (${actualTriggerPct}%)`, '#e0af68')}
        {policy.retainTail
          ? legendRow(t('bar.retain'), formatTokens(retain), '#9ece6a')
          : legendRow(t('bar.quote'), formatTokens(quote), '#9ece6a')}
        {legendRow(t('bar.headroom'), formatTokens(policy.headroomTokens), SEG_COLORS.headroom)}
      </div>
    </div>
  )
}
