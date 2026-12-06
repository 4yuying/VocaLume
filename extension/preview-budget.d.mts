export interface PreviewPressure {
 previewFloorMs?: number
 previewDutyCycle?: number
 previewsPaused?: boolean
}
export const POWER_SAVE_INTERVAL_MS: number
export class PreviewBudget {
 constructor(options?: { powerSave?: boolean })
 powerSave: boolean
 resetSource(): void
 observeSource(text: string, final?: boolean): void
 dutyCycle(pressure?: PreviewPressure): number
 complete(durationMs: number, now: number): void
 remainingMs(now: number, pressure?: PreviewPressure): number
 intervalMs(pressure?: PreviewPressure): number
}
