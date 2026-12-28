/**
 * Shared model-stream chunk consumption for reply generation (core/runtime.js)
 * and vision OCR (core/ocr.js).
 *
 * Pure logic: no Node built-ins, host services, or platform-specific code.
 * Both callers feed chunks through the same collector so text-delta
 * concatenation, first-finish / first-error-wins rules, error payload
 * normalization, and finish.kind classification cannot drift apart. Callers
 * keep their own cancellation, timeout, and user-facing error policies.
 */

export const STREAM_ERROR_CODE = 'STREAM_ERROR';

/**
 * Normalize an `error` chunk payload or a thrown provider error into the
 * `{ code, message }` shape used by failure classification.
 *
 * @param {unknown} value
 * @returns {{ code: unknown; message: unknown }}
 */
export function normalizeStreamFailure(value) {
  return {
    code: value?.code ?? STREAM_ERROR_CODE,
    message: value?.message ?? String(value),
  };
}

/**
 * Classify a finish reason's kind without stringifying untrusted values.
 *
 * `missing` means no finish reason was received (or it carried no kind);
 * every unrecognized kind is `other` so each caller can apply its own policy.
 *
 * @param {unknown} finish
 * @returns {'missing' | 'stop' | 'aborted' | 'max-tokens' | 'error' | 'other'}
 */
export function classifyFinishKind(finish) {
  const kind = finish?.kind;
  if (kind === undefined) return 'missing';
  if (kind === 'stop') return 'stop';
  if (kind === 'aborted') return 'aborted';
  if (kind === 'max-tokens') return 'max-tokens';
  if (kind === 'error') return 'error';
  return 'other';
}

/**
 * Create a chunk collector implementing the shared stream protocol:
 * - `text-delta` with a string `text` appends to the accumulated text;
 * - the first `finish` chunk's `reason` is kept;
 * - the first `error` chunk's payload (`error` ?? `failure` ?? the chunk
 *   itself) is kept both raw and normalized;
 * - any `abort` chunk marks the stream as aborted;
 * - every other chunk is ignored.
 *
 * @returns {{
 *   push: (chunk: unknown) => void,
 *   readonly text: string,
 *   readonly finish: unknown,
 *   readonly failure: unknown,
 *   readonly failureInfo: { code: unknown; message: unknown } | undefined,
 *   readonly aborted: boolean,
 * }}
 */
export function createTextStreamCollector() {
  let text = '';
  let finish;
  let hasFinish = false;
  let failure;
  let failureInfo;
  let aborted = false;

  return {
    push(chunk) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        text += chunk.text;
      } else if (chunk?.type === 'finish') {
        if (!hasFinish) {
          hasFinish = true;
          finish = chunk.reason;
        }
      } else if (chunk?.type === 'error') {
        if (failure === undefined) {
          failure = chunk.error ?? chunk.failure ?? chunk;
          failureInfo = normalizeStreamFailure(failure);
        }
      } else if (chunk?.type === 'abort') {
        aborted = true;
      }
    },
    get text() { return text; },
    get finish() { return finish; },
    get failure() { return failure; },
    get failureInfo() { return failureInfo; },
    get aborted() { return aborted; },
  };
}

/**
 * Consume an async (or sync) iterable text stream with the shared collector.
 *
 * Iterator policy is injectable so callers keep their existing semantics:
 * - `shouldStop()` is checked before every `next()`; returning true stops
 *   advancing the stream without calling `next()` again.
 * - `next(iterator)` supplies the next-step promise (default
 *   `iterator.next()`), letting a caller wrap it in its own abort wait.
 * - `cleanup` selects iterator closing:
 *   - `'await-abnormal'` (default, `for await` semantics): await
 *     `iterator.return()` only when the loop leaves before the iterator
 *     reports `done` (a throw or `shouldStop`); cleanup failures are ignored
 *     and the original error wins. Normal completion does not call `return()`.
 *   - `'detach'` (vision OCR semantics): always call `iterator.return()`
 *     without awaiting and swallow both synchronous throws and rejections.
 *
 * Errors thrown by iteration or chunk handling propagate to the caller.
 *
 * @param {AsyncIterable<unknown> | Iterable<unknown>} stream
 * @param {{
 *   shouldStop?: () => boolean,
 *   next?: (iterator: any) => any,
 *   cleanup?: 'await-abnormal' | 'detach',
 * }} [options]
 * @returns {Promise<{
 *   text: string,
 *   finish: unknown,
 *   finishKind: 'missing' | 'stop' | 'aborted' | 'max-tokens' | 'error' | 'other',
 *   failure: unknown,
 *   failureInfo: { code: unknown; message: unknown } | undefined,
 *   aborted: boolean,
 * }>}
 */
export async function collectTextStream(stream, {
  shouldStop,
  next = (iterator) => iterator.next(),
  cleanup = 'await-abnormal',
} = {}) {
  const collector = createTextStreamCollector();
  const iteratorMethod = stream?.[Symbol.asyncIterator] ?? stream?.[Symbol.iterator];
  if (typeof iteratorMethod !== 'function') {
    throw new TypeError('collectTextStream requires an iterable stream');
  }
  const iterator = iteratorMethod.call(stream);
  let completed = false;
  try {
    while (true) {
      if (shouldStop?.()) break;
      const step = await next(iterator);
      if (step.done) {
        completed = true;
        break;
      }
      collector.push(step.value);
    }
  } finally {
    if (cleanup === 'detach') {
      // Do not await a stubborn implementation; this is cleanup, not the
      // result path. A rejected return() must not become unhandled either.
      try {
        void Promise.resolve(iterator?.return?.()).catch(() => {});
      } catch { /* ignore implementation errors on cleanup */ }
    } else if (!completed) {
      // Await abnormal-exit cleanup like `for await`, but never let cleanup
      // replace the loop failure that is already propagating.
      try {
        await iterator?.return?.();
      } catch { /* ignore implementation errors on cleanup */ }
    }
  }
  return {
    text: collector.text,
    finish: collector.finish,
    finishKind: classifyFinishKind(collector.finish),
    failure: collector.failure,
    failureInfo: collector.failureInfo,
    aborted: collector.aborted,
  };
}
