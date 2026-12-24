import { t } from '../ui-language'
import React from 'react'
import { ToolIcon } from './ToolIcon'

export const SETTINGS_TABS = [
  { id: 'translate', label: 'Live translation' },
  { id: 'text', label: 'Text translation' },
  { id: 'files', label: 'File translation' },
  { id: 'subtitles', label: 'Subtitles & OBS' },
  { id: 'models', label: 'Models' },
  { id: 'more', label: 'Advanced settings' }
] as const
export type SettingsTab = typeof SETTINGS_TABS[number]['id']

export function SettingsNavigation({ selected, onSelect }: {
  selected: SettingsTab
  onSelect: (tab: SettingsTab) => void
}): React.JSX.Element {
  const nav = React.useRef<HTMLElement>(null)
  React.useLayoutEffect(() => {
    const node = nav.current
    if (!node) return
    const resize = new ResizeObserver(() => {
      const vertical = getComputedStyle(node).flexDirection === 'column'
      node.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal')
    })
    resize.observe(node)
    return () => resize.disconnect()
  }, [])
  return <nav ref={nav} className="settings-tabs" role="tablist" aria-label={t("Settings sections")}>
    {SETTINGS_TABS.map(({ id, label }, index) => <button
      key={id} id={`settings-tab-${id}`} type="button" role="tab"
      aria-selected={selected === id} aria-controls={`settings-panel-${id}`}
      tabIndex={selected === id ? 0 : -1}
      onClick={() => onSelect(id)}
      onKeyDown={(event) => {
        const next = ({ ArrowRight: (index + 1) % SETTINGS_TABS.length,
          ArrowLeft: (index + SETTINGS_TABS.length - 1) % SETTINGS_TABS.length,
          ArrowDown: (index + 1) % SETTINGS_TABS.length,
          ArrowUp: (index + SETTINGS_TABS.length - 1) % SETTINGS_TABS.length,
          Home: 0, End: SETTINGS_TABS.length - 1 } as Record<string, number>)[event.key]
        if (next === undefined) return
        event.preventDefault()
        const tab = SETTINGS_TABS[next].id
        onSelect(tab)
        document.getElementById(`settings-tab-${tab}`)?.focus()
      }}
    ><ToolIcon name={id} /><span>{t(label)}</span></button>)}
  </nav>
}
