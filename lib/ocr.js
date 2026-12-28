// Compatibility adapter (v0.2.x): accept a Cordis-shaped ctx and expose the
// pure core through explicit request-local ports. New host code can import
// ../core/ocr.js directly and pass ports from adapters/dsh-host/services.js.
import {
  resolveVisionModel as resolveVisionModelWithPorts,
  recognizeWithVision as recognizeWithVisionWithPorts,
  recognizeImage as recognizeImageWithPorts,
} from '../core/ocr.js';

// Re-export the full core surface so every public helper (including
// toProviderId, normalizeModelSelection and scanProviderModels) stays
// reachable from this compatibility entry. The local wrappers below shadow the
// same-named star exports, which ESM explicitly allows.
export * from '../core/ocr.js';

export async function createCompatPorts(ctx) {
  // Load the host adapter lazily so importing this compatibility module never
  // pulls DSH-facing code into the pure core dependency graph.
  const { createOcrPorts } = await import('../adapters/dsh-host/services.js');
  return createOcrPorts(ctx);
}

// Keys owned by a core OCR ports object. A valid ports object may omit
// defaultSelection (for example one carrying only llm/attachments/logger), so
// defaultSelection alone must not decide whether an object is ports.
const PORT_KEYS = ['llm', 'attachments', 'defaultSelection', 'logger'];

/**
 * Whether `value` is a direct ports object rather than a Cordis-shaped ctx or
 * a plain direct-service ctx (see resolveCompatPorts for the full rules).
 */
function isPortsObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    // A callable get marks a Cordis ctx: services must be resolved through it.
    if (typeof value.get === 'function') return false;
    // agentDefaultModel marks a plain direct-service ctx, which must go through
    // createCompatPorts so the live default model selection is read.
    if ('agentDefaultModel' in value) return false;
    // Otherwise any ports-owned key identifies a ports object, even when
    // defaultSelection is absent.
    return PORT_KEYS.some((key) => key in value);
  } catch {
    // A ctx proxy that rejects direct reads must be adapted via ctx.get().
    return false;
  }
}

/**
 * Read a `{ ports }` wrapper (ctx.ports or options.ctx.ports) without letting
 * a throwing Cordis proxy on direct property access break resolution. The
 * wrapped value must pass the same isPortsObject rule as a direct ports
 * input, so arrays (or any other non-ports value) are never forwarded to the
 * core as ports; they fall through to the ctx adaptation path instead.
 */
function readWrappedPorts(value) {
  try {
    const wrapped = value.ports;
    return isPortsObject(wrapped) ? wrapped : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve one request's OCR ports. Shared by resolveVisionModel,
 * recognizeWithVision and recognizeImage so all entry points agree:
 *
 * 1. An explicit ports argument (recognize*) always wins and is used as-is.
 * 2. A `{ ports }` wrapper (ctx.ports or options.ctx.ports) contributes its
 *    ports object as-is only when it passes isPortsObject, even when the
 *    wrapper has no get/defaultSelection. Arrays and other non-ports values
 *    are ignored and fall through to the rules below.
 * 3. Otherwise a Cordis-shaped ctx (callable get), a plain direct-service ctx
 *    (carrying agentDefaultModel), or a direct ports object is classified by
 *    isPortsObject: ports objects are used as-is, everything else is adapted
 *    through createCompatPorts (preserving the plain { llm, agentDefaultModel }
 *    default-model regression).
 * 4. Anything else (null/undefined/primitives) is adapted through
 *    createCompatPorts.
 *
 * A plain ctx carrying only llm/attachments/logger and a ports object with the
 * same keys cannot be told apart; both paths hand those services straight to
 * the pure core, so they behave identically.
 */
async function resolveCompatPorts(input, explicitPorts) {
  if (explicitPorts !== undefined && explicitPorts !== null) return explicitPorts;
  if (input !== null && typeof input === 'object') {
    const wrapped = readWrappedPorts(input);
    if (wrapped !== undefined) return wrapped;
    if (isPortsObject(input)) return input;
  }
  return createCompatPorts(input);
}

/**
 * Split recognize* options and resolve their ports through the shared helper,
 * so ctx, ctx.ports, explicit ports and direct ctx/ports behave the same.
 * Options may themselves be a Cordis-shaped ctx proxy, so even destructuring
 * or spreading them must not let one throwing property read abort the call.
 */
function snapshotOcrOptions(options) {
  const rest = {};
  if (options === null || (typeof options !== 'object' && typeof options !== 'function')) return rest;
  let keys;
  try {
    keys = Object.keys(options);
  } catch {
    return rest;
  }
  for (const key of keys) {
    if (key === 'ctx' || key === 'ports') continue;
    try {
      rest[key] = options[key];
    } catch {
      // A throwing option getter must not abort port resolution.
    }
  }
  return rest;
}

async function resolveOcrOptions(options) {
  const missing = options === null || options === undefined;
  const ctx = missing
    ? undefined
    : (() => { try { return options.ctx; } catch { return undefined; } })();
  const candidatePorts = missing
    ? undefined
    : (() => { try { return options.ports; } catch { return undefined; } })();
  const ports = isPortsObject(candidatePorts) ? candidatePorts : undefined;
  const rest = snapshotOcrOptions(options);
  const resolved = await resolveCompatPorts(ctx ?? options, ports);
  return { ports: resolved, ...rest };
}

export async function resolveVisionModel(ctx, signal) {
  return resolveVisionModelWithPorts(await resolveCompatPorts(ctx), signal);
}

export async function recognizeWithVision(options) {
  return recognizeWithVisionWithPorts(await resolveOcrOptions(options));
}

export async function recognizeImage(options) {
  return recognizeImageWithPorts(await resolveOcrOptions(options));
}
