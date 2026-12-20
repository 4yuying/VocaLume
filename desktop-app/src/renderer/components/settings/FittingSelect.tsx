import React, { useLayoutEffect, useRef, useState } from 'react'

/** Keep the platform picker, focus and keyboard behaviour. When a selected
 * device/model name outgrows the native one-line field, expand that field and
 * lay out its full label on as many lines as needed. */
export function FittingSelect(props: React.ComponentPropsWithoutRef<'select'>): React.JSX.Element {
  const menu = useRef<HTMLSelectElement>(null)
  const [long, setLong] = useState('')
  useLayoutEffect(() => {
    const el = menu.current
    if (!el) return
    const canvas = document.createElement('canvas').getContext('2d')
    if (!canvas) return
    const measure = (): void => {
      const style = getComputedStyle(el)
      const label = el.selectedOptions[0]?.label ?? ''
      canvas.font = style.font
      const inset = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 24
      setLong(el.clientWidth && canvas.measureText(label).width + inset > el.clientWidth ? label : '')
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [props.value, props.children])
  return <span className="fitting-select">
    <select {...props} ref={menu} data-wrap={!!long} />
    {long && <span aria-hidden="true">{long.split(/(\([a-zA-Z0-9-]{1,13}\))/g).map((word, i) =>
      i % 2 ? <span key={i} className="device-suffix">{word}</span> : word
    )}</span>}
  </span>
}
