import { describe, expect, it } from 'vitest'
import { captionBackground, captionOpacityFraction, captionOutlineStyle } from './caption-style'

describe('caption style', () => {
  it('draws the extension outline unless it is turned off', () => {
    expect(captionOutlineStyle(undefined, '#112233', 2)).toEqual({
      paintOrder: 'stroke fill',
      WebkitTextStroke: '0.4px #112233',
      textShadow: '-2px -2px 1px #112233, 2px -2px 1px #112233, -2px 2px 1px #112233, 2px 2px 1px #112233'
    })
    expect(captionOutlineStyle(false, '#112233', 2)).toEqual({ textShadow: 'none' })
    expect(captionOutlineStyle(true, '#112233', 0)).toEqual({ textShadow: 'none' })
    expect(captionOutlineStyle(true, 'red', 9).WebkitTextStroke).toBe('0.4px #000000')
  })

  it('turns a hex color and percentage into the box background', () => {
    expect(captionBackground('#1e3a8a', 60)).toBe('rgba(30, 58, 138, 0.6)')
    expect(captionBackground('nope', undefined)).toBe('rgba(0, 0, 0, 0.6)')
    expect(captionOpacityFraction(80)).toBe(0.8)
    expect(captionOpacityFraction('x')).toBe(1)
  })
})
