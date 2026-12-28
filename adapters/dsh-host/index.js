import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PluginInputError, parseGeneratePayload } from '../../core/contract.js';
import {
  createModelScanner,
  MAX_OCR_HTTP_BODY_BYTES,
  MAX_OCR_IMAGE_BYTES,
  normalizeModelSelection,
  OcrAbortedError,
  parseOcrPayload,
  recognizeImage,
} from '../../core/ocr.js';
import { collectReply, loadAssets, ModelReplyError, SKILLS_DIR } from '../../core/runtime.js';
import { SKILL_NAME } from '../../core/prompt.js';
import { clampTimeoutMs } from '../../core/timeout.js';
import { createOcrPorts, readDefaultSelection, readOptionalLogger, resolveOptionalService, warnSafely } from './services.js';

const rootDir = fileURLToPath(new URL('../../', import.meta.url));

export const inject = ['skills', 'commands', 'llm'];
export const GENERATE_API_PATH = '/ypm-reply-api/generate';
export const OCR_API_PATH = '/ypm-reply-api/ocr';
export const MAX_HTTP_BODY_BYTES = 256 * 1024;
export const MAX_DRAIN_BYTES = 64 * 1024;
export const DRAIN_TIMEOUT_MS = 2_000;
export const FALLBACK_MODEL_LOOKUP_TIMEOUT_MS = 5000;
export const REQUEST_BODY_TIMEOUT_MS = 30_000;
// OCR bodies may be up to 15 MiB (about 14 MiB of Base64), which can take
// longer than 30 s on a slow uplink. Relax the body-read deadline for the OCR
// route. Together with 30 s of vision OCR and 20 s of offline WinRT OCR, the
// worst-case path is 60 + 30 + 20 = 110 s, which fits inside the client's 120 s
// OCR request timeout (client.js OCR_REQUEST_TIMEOUT_MS).
export const OCR_REQUEST_BODY_TIMEOUT_MS = 60_000;
export { MAX_OCR_HTTP_BODY_BYTES };

const MiB = 1024 * 1024;
const REQUEST_BODY_TOO_LARGE_MESSAGE = '请求体过大，请精简原话后再试。';
const OCR_HTTP_TOO_LARGE_MESSAGE =
  `图片请求体过大，请上传原始大小不超过 ${MAX_OCR_IMAGE_BYTES / MiB} MiB 的图片`
  + `（含 Base64 编码的整体请求体上限为 ${MAX_OCR_HTTP_BODY_BYTES / MiB} MiB）。`;

class PayloadTooLargeError extends Error {
  constructor(message = REQUEST_BODY_TOO_LARGE_MESSAGE) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

class RequestAbortedError extends Error {
  constructor() {
    super('已取消生成。');
    this.name = 'RequestAbortedError';
  }
}

class LookupTimeoutError extends Error {
  constructor() {
    super('DSH 模型列表查询超时');
    this.name = 'LookupTimeoutError';
  }
}

class RequestBodyTimeoutError extends Error {
  constructor() {
    super('读取请求体超时，请检查网络后重试。');
    this.name = 'RequestBodyTimeoutError';
  }
}

const fallbackDestroyTimers = new WeakMap();

function ignoreLateRequestError() {}

function attachLateErrorGuard(req) {
  req.off?.('error', ignoreLateRequestError);
  req.on?.('error', ignoreLateRequestError);
}

function readStreamFlags(req) {
  try {
    return {
      readable: true,
      ended: Boolean(req.readableEnded),
      destroyed: Boolean(req.destroyed),
    };
  } catch {
    return { readable: false, ended: true, destroyed: true };
  }
}

function clearFallbackDestroyTimer(req) {
  const timer = fallbackDestroyTimers.get(req);
  if (timer === undefined) return;
  clearTimeout(timer);
  fallbackDestroyTimers.delete(req);
}

function destroyRequestSafely(req) {
  attachLateErrorGuard(req);
  const { readable, ended, destroyed } = readStreamFlags(req);
  if (readable && !ended && !destroyed) {
    req.destroy?.();
  }
}

function armFallbackDestroyTimer(req, timeoutMs = DRAIN_TIMEOUT_MS) {
  clearFallbackDestroyTimer(req);
  const { readable, ended, destroyed } = readStreamFlags(req);
  if (!readable || ended || destroyed) return;
  const timer = setTimeout(() => {
    fallbackDestroyTimers.delete(req);
    destroyRequestSafely(req);
  }, clampTimeoutMs(timeoutMs));
  timer.unref?.();
  fallbackDestroyTimers.set(req, timer);
}

function chunkByteLength(chunk) {
  if (typeof chunk === 'string') return Buffer.byteLength(chunk, 'utf8');
  if (ArrayBuffer.isView(chunk)) return chunk.byteLength;
  return toRequestBodyBuffer(chunk).byteLength;
}

function hasHeader(headers, targetName) {
  const lower = targetName.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

function sendJson(res, statusCode, body, extraHeaders = {}, onFlushed) {
  if (res.writableEnded || res.destroyed || res.headersSent) return false;
  const encoded = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(encoded.byteLength),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  if (typeof onFlushed === 'function') {
    res.end(encoded, onFlushed);
  } else {
    res.end(encoded);
  }
  return true;
}

function drainRequestBody(
  req,
  { maxBytes = MAX_DRAIN_BYTES, timeoutMs = DRAIN_TIMEOUT_MS } = {},
) {
  clearFallbackDestroyTimer(req);
  // Keep a no-op error listener because a client may reset the connection or
  // teardown may destroy the stream while it is being drained; a late 'error'
  // must not become uncaught.
  attachLateErrorGuard(req);
  const { readable, ended, destroyed } = readStreamFlags(req);
  if (!readable || ended || destroyed) {
    if (readable && !destroyed) req.resume?.();
    return { destroy() {} };
  }

  let drainedBytes = 0;
  let finished = false;
  let timer;

  const stop = () => {
    if (finished) return;
    finished = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    req.off?.('data', onData);
    req.off?.('end', stop);
    req.off?.('close', stop);
  };

  const destroy = () => {
    stop();
    destroyRequestSafely(req);
  };

  const onData = (chunk) => {
    if (finished) return;
    drainedBytes += chunkByteLength(chunk);
    if (drainedBytes > maxBytes) {
      destroy();
    }
  };

  req.on?.('data', onData);
  req.on?.('end', stop);
  req.on?.('close', stop);
  timer = setTimeout(destroy, clampTimeoutMs(timeoutMs));
  timer.unref?.();
  req.resume?.();
  return { destroy };
}

function sendRejectionJson(req, res, statusCode, body, extraHeaders = {}) {
  // Bound draining immediately so an abusive client cannot keep streaming
  // unboundedly while the rejection response is flushing, then tear down the
  // request stream once the JSON error response has been written.
  const drain = drainRequestBody(req);
  const headers = hasHeader(extraHeaders, 'connection')
    ? extraHeaders
    : { ...extraHeaders, Connection: 'close' };
  let closed = false;
  const finalize = () => {
    if (closed) return;
    closed = true;
    res.off?.('close', finalize);
    drain.destroy();
  };
  const sent = sendJson(res, statusCode, body, headers, finalize);
  if (sent && !closed) {
    res.once?.('close', finalize);
  }
}

function validateJsonPostRequest(req, res, peer, maxBytes, tooLargeMessage) {
  if (peer?.principal?.kind !== 'owner') {
    sendRejectionJson(req, res, 403, { ok: false, error: '当前账号无权调用此接口。' });
    return false;
  }
  if (String(req.method ?? '').toUpperCase() !== 'POST') {
    sendRejectionJson(req, res, 405, { ok: false, error: '仅支持 POST 请求。' }, { Allow: 'POST' });
    return false;
  }
  const contentType = String(req.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    sendRejectionJson(req, res, 415, { ok: false, error: '仅支持 application/json 请求。' });
    return false;
  }
  const contentLength = Number(req.headers?.['content-length']);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    sendRejectionJson(req, res, 413, { ok: false, error: tooLargeMessage });
    return false;
  }
  return true;
}

// Node's HTTP `data` events normally deliver Buffer chunks. Reusing those
// chunks in place avoids a second full copy of a 15 MiB OCR body; strings and
// plain Uint8Array chunks still get a Buffer view before Buffer.concat runs.
export function toRequestBodyBuffer(chunk) {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === 'string') return Buffer.from(chunk, 'utf8');
  return Buffer.from(chunk);
}

export function readRequestBody(
  req,
  maxBytes,
  signal,
  tooLargeMessage,
  timeoutMs = REQUEST_BODY_TIMEOUT_MS,
) {
  if (signal?.aborted || req.destroyed) {
    req.destroy?.();
    return Promise.reject(new RequestAbortedError());
  }
  if (req.readableEnded) return Promise.resolve('');
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    let deadlineTimer;

    const clearDeadline = () => {
      if (deadlineTimer === undefined) return;
      clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    };

    const cleanup = () => {
      req.off?.('data', onData);
      req.off?.('end', onEnd);
      req.off?.('error', onError);
      req.off?.('close', onClose);
      signal?.removeEventListener('abort', onAbort);
      clearDeadline();
    };

    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    // One absolute deadline is armed once when reading starts and is never
    // extended by incoming chunks. A slow drip whose chunks each arrive inside
    // the timeout window therefore still cannot keep the request alive past
    // the total deadline. Non-finite/overflow values clamp to the maximum
    // timer delay and <= 0 fires immediately instead of disabling the timeout.
    const timeoutDelayMs = clampTimeoutMs(timeoutMs);
    const onTimeout = () => {
      if (settled) return;
      attachLateErrorGuard(req);
      fail(new RequestBodyTimeoutError());
      armFallbackDestroyTimer(req);
      req.resume?.();
    };

    const abortRequest = () => {
      if (settled) return;
      attachLateErrorGuard(req);
      fail(new RequestAbortedError());
      req.destroy?.();
    };

    const onAbort = () => {
      abortRequest();
    };

    const onClose = () => {
      if (!settled) abortRequest();
    };

    const onData = (chunk) => {
      if (settled) return;
      // `String(chunk)` on a Uint8Array produces comma-separated bytes, so
      // only strings are decoded as text; other chunks are retained as bytes.
      const buf = toRequestBodyBuffer(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        // Keep draining briefly so the caller can flush the 413 response;
        // sendRejectionJson replaces this fallback timer with bounded byte/time
        // draining and destroys req once the response is flushed.
        attachLateErrorGuard(req);
        fail(new PayloadTooLargeError(tooLargeMessage));
        armFallbackDestroyTimer(req);
        req.resume?.();
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, totalBytes).toString('utf8'));
    };

    const onError = (error) => {
      if (signal?.aborted || req.complete === false) {
        fail(new RequestAbortedError());
        return;
      }
      fail(error);
    };

    req.on?.('data', onData);
    req.on?.('end', onEnd);
    req.on?.('error', onError);
    req.on?.('close', onClose);
    signal?.addEventListener('abort', onAbort, { once: true });
    deadlineTimer = setTimeout(onTimeout, timeoutDelayMs);
    deadlineTimer.unref?.();
  });
}

function lookupWithDeadline(start, signal, timeoutMs) {
  if (signal?.aborted) return Promise.reject(new RequestAbortedError());
  const timeoutDelayMs = clampTimeoutMs(timeoutMs);
  if (timeoutDelayMs <= 0) return Promise.reject(new LookupTimeoutError());
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      settle(value);
    };
    const onAbort = () => finish(reject, new RequestAbortedError());
    signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(
      () => finish(reject, new LookupTimeoutError()),
      timeoutDelayMs,
    );
    timer.unref?.();
    Promise.resolve().then(start).then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error),
    );
  });
}

export async function lookupFallbackModel(ctx, signal, timeoutMs = FALLBACK_MODEL_LOOKUP_TIMEOUT_MS) {
  if (signal?.aborted) return { model: undefined, reason: 'aborted' };
  const selection = normalizeModelSelection(readDefaultSelection(ctx));
  if (selection) return { model: selection, reason: 'found' };

  const llm = resolveOptionalService(ctx, 'llm');
  if (typeof llm?.listProviders !== 'function' || typeof llm?.listModels !== 'function') {
    return { model: undefined, reason: 'unavailable' };
  }

  const deadline = Date.now() + clampTimeoutMs(timeoutMs);
  const scanner = createModelScanner({
    llm,
    logger: readOptionalLogger(ctx),
    signal,
    guard: (start) => lookupWithDeadline(start, signal, deadline - Date.now()),
    onProviderError: (_providerId, error) => (
      !(error instanceof RequestAbortedError)
      && !(error instanceof LookupTimeoutError)
      && !signal?.aborted
    ),
  });
  let scan;
  try {
    scan = await scanner.scan();
  } catch (error) {
    if (error instanceof RequestAbortedError || signal?.aborted) return { model: undefined, reason: 'aborted' };
    if (error instanceof LookupTimeoutError) {
      warnSafely(ctx, 'dsh-ypm-reply: 查询模型列表超时，已跳过自动回退', error);
      return { model: undefined, reason: 'timeout' };
    }
    warnSafely(ctx, 'dsh-ypm-reply: 查询默认模型提供商列表失败', error);
    return { model: undefined, reason: 'error' };
  }
  if (scan.status === 'aborted' || signal?.aborted) return { model: undefined, reason: 'aborted' };
  if (scan.status === 'found') return { model: scan.model, reason: 'found' };
  return { model: undefined, reason: scan.providerError ? 'error' : 'unavailable' };
}

export async function resolveFallbackModel(ctx, signal, timeoutMs = FALLBACK_MODEL_LOOKUP_TIMEOUT_MS) {
  return (await lookupFallbackModel(ctx, signal, timeoutMs)).model;
}

// One request can be cancelled by either the client dropping its connection or
// the socket closing before the response is complete. Keep this wiring shared
// by the generate and OCR routes so their cleanup cannot drift apart.
function trackRequestLifetime(req, res) {
  const abortController = new AbortController();
  const abort = () => {
    if (!abortController.signal.aborted) abortController.abort();
  };
  const onResClose = () => {
    if (!res.writableEnded) abort();
  };
  const onReqClose = () => {
    if (!req.complete) abort();
  };
  req.on?.('close', onReqClose);
  res.on?.('close', onResClose);
  return {
    signal: abortController.signal,
    dispose() {
      req.off?.('close', onReqClose);
      res.off?.('close', onResClose);
    },
  };
}

function respondRouteError(ctx, req, res, error, request, options) {
  if (error instanceof PayloadTooLargeError) {
    sendRejectionJson(req, res, 413, { ok: false, error: error.message });
    return;
  }
  if (error instanceof RequestBodyTimeoutError) {
    sendRejectionJson(req, res, 408, { ok: false, error: error.message });
    return;
  }
  if (error instanceof RequestAbortedError || error instanceof OcrAbortedError || request.signal.aborted) {
    return;
  }
  if (error instanceof PluginInputError) {
    sendJson(res, 400, { ok: false, error: error.message });
    return;
  }
  if (options.includeModelReplyError && error instanceof ModelReplyError) {
    sendJson(res, 502, { ok: false, error: error.message });
    return;
  }
  warnSafely(ctx, options.logMessage, error);
  sendJson(res, 500, { ok: false, error: options.unexpectedMessage });
}

// Shared shell for both JSON routes: owner/method/content-type/Content-Length
// validation, request-lifetime tracking, bounded body reading and the common
// error-to-status mapping. Each route only supplies its body limit and the
// work that runs after the raw JSON body has been read.
async function runJsonRoute(ctx, req, res, peer, options) {
  let request;
  try {
    if (!validateJsonPostRequest(req, res, peer, options.maxBytes, options.tooLargeMessage)) return;
    request = trackRequestLifetime(req, res);
    const rawBody = await readRequestBody(
      req,
      options.maxBytes,
      request.signal,
      options.tooLargeMessage,
      options.bodyTimeoutMs,
    );
    await options.handle(rawBody, request, res);
  } catch (error) {
    respondRouteError(ctx, req, res, error, request ?? { signal: { aborted: false } }, {
      includeModelReplyError: options.includeModelReplyError,
      logMessage: options.logMessage,
      unexpectedMessage: options.unexpectedMessage,
    });
  } finally {
    request?.dispose();
  }
}

async function handleGenerateRequest(ctx, assets, req, res, peer) {
  await runJsonRoute(ctx, req, res, peer, {
    maxBytes: MAX_HTTP_BODY_BYTES,
    bodyTimeoutMs: REQUEST_BODY_TIMEOUT_MS,
    tooLargeMessage: REQUEST_BODY_TOO_LARGE_MESSAGE,
    includeModelReplyError: true,
    logMessage: 'dsh-ypm-reply: HTTP 生成回函时发生未预期的错误',
    unexpectedMessage: '生成回函时遇到意外错误，请再试一次。',
    handle: async (rawBody, request, res) => {
      const payload = parseGeneratePayload(rawBody);
      const lookup = await lookupFallbackModel(ctx, request.signal);
      if (request.signal.aborted) return;
      if (!lookup.model) {
        if (lookup.reason === 'timeout') {
          sendJson(res, 504, { ok: false, error: '查询 DSH 可用模型超时，请稍后重试。' });
          return;
        }
        if (lookup.reason === 'error') {
          sendJson(res, 502, { ok: false, error: '读取 DSH 模型列表失败，请稍后重试。' });
          return;
        }
        sendJson(res, 503, { ok: false, error: '当前还没有可用模型，请先在 DSH 中配置或选择一个默认模型。' });
        return;
      }
      const text = await collectReply({
        llm: resolveOptionalService(ctx, 'llm'),
        model: lookup.model,
        payload,
        assets,
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      sendJson(res, 200, { ok: true, text });
    },
  });
}

async function handleOcrRequest(ctx, req, res, peer) {
  await runJsonRoute(ctx, req, res, peer, {
    maxBytes: MAX_OCR_HTTP_BODY_BYTES,
    bodyTimeoutMs: OCR_REQUEST_BODY_TIMEOUT_MS,
    tooLargeMessage: OCR_HTTP_TOO_LARGE_MESSAGE,
    includeModelReplyError: false,
    logMessage: 'dsh-ypm-reply: HTTP 图片识别时发生未预期的错误',
    unexpectedMessage: '图片识别时遇到意外错误，请再试一次。',
    handle: async (rawBody, request, res) => {
      const image = parseOcrPayload(rawBody);
      if (request.signal.aborted) return;
      const outcome = await recognizeImage({
        ports: createOcrPorts(ctx),
        image,
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (outcome.ok) {
        const body = {
          ok: true,
          text: outcome.text,
          engine: outcome.engine,
          ...(outcome.fallbackReason ? { fallbackReason: outcome.fallbackReason } : {}),
        };
        sendJson(res, 200, body);
        return;
      }
      sendJson(res, outcome.statusCode ?? 502, { ok: false, error: outcome.error });
    },
  });
}

/**
 * Host half of dsh-ypm-reply: register the packaged skill, the session command,
 * and a protected HTTP fallback route when no conversation session is active.
 * Model choice is read from the current session (or DSH's default model for
 * the fallback route); only the request-local reasoning effort comes from the
 * validated payload. No global default, profile or session model event is
 * written by this plugin.
 */
export function apply(ctx) {
  let assets;
  try {
    assets = loadAssets(rootDir);
  } catch (error) {
    throw new Error('dsh-ypm-reply: 插件资源加载失败，请重新安装完整的插件包。', { cause: error });
  }

  ctx.effect(() => ctx.skills.register({
    name: SKILL_NAME,
    description: assets.skillDescription,
    content: assets.skillBody,
    source: 'bundled',
    provider: 'dsh-ypm-reply',
    path: assets.skillPath,
    resourceBase: { kind: 'directory', path: join(rootDir, ...SKILLS_DIR.split('/')) },
    invocation: { modelInvocable: true, userInvocable: true },
  }));

  ctx.effect(() => ctx.commands.register({
    name: 'ypm-reply',
    description: '用「哈克回函」页面选定的发送场合与目标生成回函（请从哈克回函页面发起）。',
    recordInput: false,
    handler: async (invocation) => {
      try {
        const payload = parseGeneratePayload(invocation.rawInput);
        const model = invocation.agent?.model?.current?.();
        const text = await collectReply({
          llm: resolveOptionalService(ctx, 'llm'),
          model,
          payload,
          assets,
          signal: invocation.signal,
        });
        return { kind: 'success', text };
      } catch (error) {
        if (error instanceof PluginInputError || error instanceof ModelReplyError) {
          return { kind: 'error', text: error.message };
        }
        warnSafely(ctx, 'dsh-ypm-reply: 生成回函时发生未预期的错误', error);
        return { kind: 'error', text: '生成回函时遇到意外错误，请再试一次。' };
      }
    },
  }));

  if (typeof ctx.inject !== 'function') {
    warnSafely(ctx, 'dsh-ypm-reply: 当前 DSH 不支持 webServer 注入，图片/HTTP 回退接口不可用。');
  } else {
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact',
        path: GENERATE_API_PATH,
        auth: 'required',
        handler: async (req, res, peer) => {
          await handleGenerateRequest(ctx, assets, req, res, peer);
        },
      }), 'ypm-reply: http generate route');

      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact',
        path: OCR_API_PATH,
        auth: 'required',
        handler: async (req, res, peer) => {
          await handleOcrRequest(ctx, req, res, peer);
        },
      }), 'ypm-reply: http ocr route');
    });
  }
}
