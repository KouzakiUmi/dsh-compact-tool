/**
 * The gear entry appended inside the model-selector menu
 * (`conversation.input.model.options`, session scope). Secondary entry to
 * the per-model compaction panel — clicking dismisses the menu and asks this
 * session's dock meter to open its popover. Rendered as `<button role="menuitem">`
 * per the slot contract (`ModelMenuOptions`) so `ModelSelect`'s Arrow-key and
 * Tab roving (`button[role="menuitem"]`) reaches it.
 */

import { formatTokens } from './format.js'
import type { Translator } from './hooks.js'
import { requestDockPopover } from './dialog.js'
import { useModelRoute, type ContextPressureView, type UseProjection } from './sessionKit.js'

export interface GearOptionProps {
  locked?: boolean | undefined
  dismiss(): void
  reportFailure?(message: string): void
  useProjection?: UseProjection | undefined
  sessionId: string
  t: Translator
}

export function GearOption(props: GearOptionProps): JSX.Element | null {
  const { useProjection, t } = props
  const route = useModelRoute(useProjection)
  const pressure = useProjection?.('contextPressure') as ContextPressureView | undefined
  if (useProjection === undefined) return null

  const enabled = props.locked !== true && route !== undefined
  const projected = pressure?.projectedTokens ?? pressure?.pressureTokens
  const summary = projected !== undefined && pressure?.contextWindow !== undefined
    ? `${formatTokens(projected)}/${formatTokens(pressure.contextWindow)}`
    : undefined

  const open = () => {
    if (!enabled || route === undefined) return
    props.dismiss()
    requestDockPopover(props.sessionId)
  }

  return (
    <button
      type="button"
      role="menuitem"
      disabled={!enabled}
      aria-disabled={!enabled}
      title={route === undefined ? t('dock.noModel') : t('gear.description')}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        textAlign: 'left',
        font: 'inherit',
        color: 'inherit',
        background: 'transparent',
        border: 0,
        borderRadius: 6,
        padding: '7px 10px',
        fontSize: 13,
        cursor: enabled ? 'pointer' : 'default',
        opacity: enabled ? 1 : 0.45,
      }}
      onClick={open}
    >
      <span aria-hidden>⚙</span>
      <span style={{ flex: 1 }}>{t('gear.label')}</span>
      {summary !== undefined && (
        <span style={{ fontSize: 11, opacity: 0.55, fontVariantNumeric: 'tabular-nums' }}>{summary}</span>
      )}
    </button>
  )
}
