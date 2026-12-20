import { expect, it } from 'vitest'
import { liveDialoguePage } from './live-dialogue'

it.each(['https://www.twitch.tv/test_01', 'youtube.com/watch?v=abcdefghijk&t=5',
  'https://www.youtube.com/live/abcdefghijk', 'https://youtu.be/abcdefghijk',
  'https://www.youtube.com/@example/live'])('accepts a supported page %s', url => {
  expect(liveDialoguePage(url)).toBe(true)
})
it.each(['', 'https://youtube.com.test/live/abcdefghijk', 'https://www.twitch.tv/videos/123',
  'https://www.youtube.com/watch?v=x', 'file:///watch?v=abcdefghijk', 'https://youtube.com@twitch.tv/user'])(
  'keeps other inputs out of live analysis %s', url => expect(liveDialoguePage(url)).toBe(false))
