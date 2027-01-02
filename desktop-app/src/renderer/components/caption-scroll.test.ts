import { expect, it, vi } from 'vitest'
import { followCaptionLines } from './caption-scroll'

it('follows revisions without re-observing unchanged lines and still follows late layout', () => {
  const first = { id: 'first' }
  const second = { id: 'second' }
  const children = [first]
  const box = { children: children as unknown as HTMLCollection, scrollHeight: 80, scrollTop: 0 }
  const observer = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
  let resized!: () => void
  const follower = followCaptionLines(box, callback => {
    resized = callback
    return observer
  })
  follower.sync()
  expect(box.scrollTop).toBe(80)
  box.scrollTop = 0
  follower.sync()
  expect(box.scrollTop).toBe(80)
  expect(observer.observe).toHaveBeenCalledTimes(1)
  expect(observer.unobserve).not.toHaveBeenCalled()

  children.push(second)
  follower.sync()
  children.shift()
  follower.sync()
  expect(observer.observe).toHaveBeenCalledTimes(2)
  expect(observer.observe).toHaveBeenLastCalledWith(second)
  expect(observer.unobserve).toHaveBeenCalledTimes(1)
  expect(observer.unobserve).toHaveBeenCalledWith(first)
  box.scrollHeight = 120
  resized()
  expect(box.scrollTop).toBe(120)
  follower.disconnect()
  expect(observer.disconnect).toHaveBeenCalledTimes(1)
})
