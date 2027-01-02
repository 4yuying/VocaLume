export interface PreviewPressure {
 previewFloorMs?: number
 previewDutyCycle?: number
 previewsPaused?: boolean
 thermalState?: string
 speedLimit?: number
 lowPowerMode?: boolean | null
 coolingDown?: boolean
 memoryPressure?: string
}
export class PreviewBudget {
 resetSource(): void
 observeSource(text: string, final?: boolean): void
 dutyCycle(pressure?: PreviewPressure): number
 complete(durationMs: number, now: number): void
 remainingMs(now: number, pressure?: PreviewPressure): number
 intervalMs(pressure?: PreviewPressure): number
 /** The cost of an extra look, which does not count as a preview. */
 glanced(durationMs: number): void
 /** Time from one reading to an extra look, or 0 for none. */
 glanceIntervalMs(pressure?: PreviewPressure): number
}
