/**
 * Pure timeout clamping shared across OCR and host HTTP/model-lookup timers.
 *
 * Node.js clamps timer delays above 2^31 - 1 ms to 1 ms and emits a
 * TimeoutOverflowWarning. Missing, blank, non-numeric, NaN, and +Infinity
 * values therefore map to MAX_TIMER_DELAY_MS instead of accidentally firing
 * immediately via Number() coercion, while explicit non-positive numbers
 * (including 0 and -Infinity) map to 0 for an immediate timeout.
 */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

export function clampTimeoutMs(timeoutMs) {
  let delay;
  if (typeof timeoutMs === 'number') {
    delay = timeoutMs;
  } else if (typeof timeoutMs === 'string') {
    const trimmed = timeoutMs.trim();
    if (trimmed.length === 0) return MAX_TIMER_DELAY_MS;
    delay = Number(trimmed);
  } else {
    return MAX_TIMER_DELAY_MS;
  }
  if (Number.isNaN(delay)) return MAX_TIMER_DELAY_MS;
  if (delay <= 0) return 0;
  return Math.min(delay, MAX_TIMER_DELAY_MS);
}
