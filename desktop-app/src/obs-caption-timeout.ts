// Zero preserves the original behavior until another cue or a session stop.
export const obsCaptionTimeouts = [3, 5, 10] as const
export type ObsCaptionTimeout = 0 | typeof obsCaptionTimeouts[number]

export function isObsCaptionTimeout(value: unknown): value is ObsCaptionTimeout {
  return value === 0 || obsCaptionTimeouts.some(seconds => value === seconds)
}
