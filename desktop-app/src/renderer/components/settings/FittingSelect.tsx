import React, { useLayoutEffect, useRef, useState } from 'react'

/** Keep the platform picker, focus and keyboard behaviour. When a selected
 * device/model name outgrows the native one-line field, expand that field and
 * lay out its full label on as many lines as needed. */
export function FittingSelect(props: React.ComponentPropsWithoutRef<'select'>): React.JSX.Element {
  const menu = useRef<HTMLSelectElement>(null)
  const remeasure = useRef<(() => void) | null>(null)
  const [long, setLong] = useState('')
  useLayoutEffect(() => {
    const el = menu.current
    if (!el) return
    let canvas: CanvasRenderingContext2D | null = null
    const measure = (): void => {
      const width = el.clientWidth
      if (!width) {
        canvas = null
        setLong('')
        return
      }
      canvas ??= document.createElement('canvas').getContext('2d')
      if (!canvas) return
      const style = getComputedStyle(el)
      const label = el.selectedOptions[0]?.label ?? ''
      canvas.font = style.font
      // With the inset chevron its space is already in the CSS padding.
      // In high contrast keep a stable native reserve, even while wrapped.
      const native = window.matchMedia('(forced-colors: active)').matches
      const inset = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + (native ? 24 : 2)
      setLong(canvas.measureText(label).width + inset > width ? label : '')
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    remeasure.current = measure
    return () => {
      remeasure.current = null
      observer.disconnect()
    }
  }, [])
  // Options are often fresh JSX objects on every settings render. Keep the
  // observer and canvas, but still read the current label and styles after commit.
  useLayoutEffect(() => { remeasure.current?.() }, [props.value, props.children])
  return <span className="fitting-select">
    <select {...props} ref={menu} data-wrap={!!long} />
    {long && <span aria-hidden="true">{long.split(/(\([a-zA-Z0-9-]{1,13}\))/g).map((word, i) =>
      i % 2 ? <span key={i} className="device-suffix">{word}</span> : word
    )}</span>}
  </span>
}
