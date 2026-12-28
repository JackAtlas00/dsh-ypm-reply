import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import * as plugin from '../index.js';
import {
  DRAIN_TIMEOUT_MS,
  MAX_DRAIN_BYTES,
  OCR_REQUEST_BODY_TIMEOUT_MS,
  readRequestBody,
  toRequestBodyBuffer,
} from '../adapters/dsh-host/index.js';
import {
  createOcrPorts,
  readDefaultSelection,
  resolveOptionalService,
} from '../adapters/dsh-host/services.js';
import { VISION_OCR_TIMEOUT_MS, WINRT_OCR_TIMEOUT_MS } from '../lib/ocr.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function setup({
  model = { provider: 'p', model: 'm', reasoningEffort: 'low' },
  defaultModel,
  attachments,
  resolveModelInfo,
  providers,
  modelsByProvider,
  chunks = REPLY_CHUNKS,
  throwInStream,
  onStream,
  withWebServer = true,
} = {}) {
  const effects = [];
  const webEffects = [];
  const skills = [];
  const commands = [];
  const routes = [];
  const warnings = [];
  const streamCalls = [];

  const ctx = {
    effect(fn, label) {
      const cleanup = fn();
      effects.push({ cleanup, label });
      return cleanup;
    },
    get(name) {
      if (name === 'agentDefaultModel') return defaultModel;
      if (name === 'attachments') return attachments;
      if (name === 'llm') return ctx.llm;
      return undefined;
    },
    ...(attachments !== undefined ? { attachments } : {}),
    inject(deps, callback) {
      if (withWebServer && Array.isArray(deps) && deps.includes('webServer')) {
        callback({
          effect(fn, label) {
            const cleanup = fn();
            webEffects.push({ cleanup, label });
            return cleanup;
          },
          webServer: {
            register(route) {
              routes.push(route);
              return () => {};
            },
          },
        });
      }
    },
    skills: {
      register(definition) {
        skills.push(definition);
        return () => {};
      },
    },
    commands: {
      register(definition) {
        commands.push(definition);
        return () => {};
      },
    },
    llm: {
      stream(options) {
        streamCalls.push(options);
        if (onStream) return onStream(options);
        return (async function* generate() {
          if (throwInStream) throw throwInStream;
          for (const chunk of chunks) yield chunk;
        })();
      },
      ...(resolveModelInfo !== undefined ? { resolveModelInfo } : {}),
      ...(providers !== undefined ? { listProviders: typeof providers === 'function' ? providers : () => providers } : {}),
      ...(modelsByProvider !== undefined
        ? {
            listModels: typeof modelsByProvider === 'function'
              ? modelsByProvider
              : async (providerId) => modelsByProvider[providerId] ?? [],
          }
        : {}),
    },
    logger: {
      warn(...args) {
        warnings.push(args);
      },
    },
  };
  plugin.apply(ctx);
  const command = commands[0];
  const route = routes.find((r) => r.path === plugin.GENERATE_API_PATH);
  const ocrRoute = routes.find((r) => r.path === plugin.OCR_API_PATH);
  const agent = {
    model: {
      current() {
        return model;
      },
    },
  };
  return { effects, webEffects, skills, commands, command, routes, route, ocrRoute, warnings, streamCalls, agent };
}

const OWNER_PEER = Object.freeze({ principal: Object.freeze({ kind: 'owner' }) });

function createFakeReqRes({ method = 'POST', headers, body = undefined } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = headers === undefined ? { 'content-type': 'application/json' } : headers;
  req.aborted = false;
  req.complete = false;
  req.readableEnded = false;
  req.destroyed = false;
  req.resumed = false;
  req.resume = () => { req.resumed = true; };
  req.destroy = () => { req.destroyed = true; };

  const res = new EventEmitter();
  res.statusCode = undefined;
  res.headers = undefined;
  res.chunks = [];
  res.writableEnded = false;
  res.destroyed = false;
  res.writeHead = (statusCode, responseHeaders = {}) => {
    res.statusCode = statusCode;
    res.headers = responseHeaders;
  };
  res.end = (chunk, callback) => {
    if (chunk !== undefined) {
      res.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
    }
    res.writableEnded = true;
    if (typeof callback === 'function') callback();
  };
  res.json = () => JSON.parse(Buffer.concat(res.chunks).toString('utf8'));

  const sendBody = () => {
    if (body !== undefined) {
      const list = Array.isArray(body) ? body : [body];
      for (const piece of list) {
        req.emit('data', Buffer.isBuffer(piece) ? piece : Buffer.from(String(piece), 'utf8'));
      }
    }
    req.complete = true;
    req.readableEnded = true;
    req.emit('end');
    // Match Node 16+ HTTP server behavior: req emits 'close' after body finishes.
    req.emit('close');
  };

  return { req, res, sendBody };
}

async function invokeRoute(route, options = {}) {
  const { req, res, sendBody } = createFakeReqRes(options);
  const peer = Object.prototype.hasOwnProperty.call(options, 'peer') ? options.peer : OWNER_PEER;
  const promise = route.handler(req, res, peer);
  if (options.autoSend !== false && (options.method ?? 'POST').toUpperCase() === 'POST') {
    queueMicrotask(sendBody);
  }
  await promise;
  return { req, res };
}

const MODEL_OK = {
  provider: 'p',
  model: 'm',
  reasoningEffort: 'low',
};

const REPLY_CHUNKS = [
  { type: 'text-delta', index: 0, text: '前言\n【可发】\n王哥，我确认一下排期。' },
  { type: 'finish', reason: { kind: 'stop' } },
];

function payload(overrides = {}) {
  return JSON.stringify({
    effort: 'high',
    occasion: 'private',
    target: 'C',
    text: '这个抽空弄一下',
    ...overrides,
  });
}

test('the host half injects exactly the skills, commands and llm services', () => {
  assert.deepEqual(plugin.inject, ['skills', 'commands', 'llm']);
});

test('apply registers the bundled skill with the packaged files', () => {
  const { skills, effects } = setup({ model: MODEL_OK, chunks: REPLY_CHUNKS });
  assert.equal(skills.length, 1);
  const skill = skills[0];
  assert.equal(skill.name, 'ypm-reply-skill');
  assert.equal(skill.source, 'bundled');
  assert.equal(skill.provider, 'dsh-ypm-reply');
  assert.equal(skill.path, join(ROOT, '.agents', 'skills', 'ypm_reply_skill.md'));
  assert.deepEqual(skill.resourceBase, {
    kind: 'directory',
    path: join(ROOT, '.agents', 'skills'),
  });
  assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true });
  assert.equal(skill.content.startsWith('# 哈克回函'), true);
  assert.equal(skill.description.length > 0, true);
  assert.equal(effects.length, 2);
  assert.equal(effects.every(effect => typeof effect.cleanup === 'function'), true);
});

test('apply registers one hidden-argument ypm-reply command', () => {
  const { commands, effects } = setup({ model: MODEL_OK, chunks: REPLY_CHUNKS });
  assert.equal(commands.length, 1);
  const command = commands[0];
  assert.equal(command.name, 'ypm-reply');
  assert.equal(command.recordInput, false);
  assert.equal(typeof command.handler, 'function');
  assert.equal(command.input, undefined);
  assert.match(command.description, /哈克回函/u);
  assert.equal(effects.length, 2);
});

test('apply registers protected exact HTTP generate and ocr routes on webServer', () => {
  const { routes, route, ocrRoute, webEffects } = setup();
  assert.equal(routes.length, 2);
  assert.ok(route);
  assert.equal(route.kind, 'exact');
  assert.equal(route.path, '/ypm-reply-api/generate');
  assert.equal(route.auth, 'required');
  assert.equal(typeof route.handler, 'function');

  assert.ok(ocrRoute);
  assert.equal(ocrRoute.kind, 'exact');
  assert.equal(ocrRoute.path, '/ypm-reply-api/ocr');
  assert.equal(ocrRoute.auth, 'required');
  assert.equal(typeof ocrRoute.handler, 'function');

  assert.equal(webEffects.length, 2);
  assert.equal(webEffects.every((effect) => typeof effect.cleanup === 'function'), true);

  // Without webServer, host plugin still initializes cleanly.
  const withoutWeb = setup({ withWebServer: false });
  assert.equal(withoutWeb.routes.length, 0);
  assert.equal(withoutWeb.commands.length, 1);
  assert.equal(withoutWeb.skills.length, 1);
});

test('apply warns instead of crashing when webServer injection is unavailable', () => {
  const warnings = [];
  const ctx = {
    effect(fn) {
      return fn();
    },
    get() {
      return undefined;
    },
    skills: { register() { return () => {}; } },
    commands: { register() { return () => {}; } },
    llm: {},
    logger: {
      warn(...args) {
        warnings.push(args);
      },
    },
  };

  assert.doesNotThrow(() => plugin.apply(ctx));
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /webServer/u);
});

test('the command uses the window effort and the current session provider/model', async () => {
  const setupResult = setup({ model: MODEL_OK, chunks: REPLY_CHUNKS });
  const signal = new AbortController().signal;
  const result = await setupResult.command.handler({
    rawInput: payload(),
    agent: setupResult.agent,
    signal,
  });
  assert.deepEqual(result, { kind: 'success', text: '【可发】\n王哥，我确认一下排期。' });
  assert.equal(setupResult.streamCalls.length, 1);
  const options = setupResult.streamCalls[0];
  assert.equal(options.provider, 'p');
  assert.equal(options.model, 'm');
  assert.equal(options.reasoningEffort, 'high');
  assert.equal(options.signal, signal);
  assert.equal(MODEL_OK.reasoningEffort, 'low', 'the session selection must not be mutated');
});

test('the command refuses malformed payloads without calling the model', async () => {
  const { command, agent, streamCalls } = setup({ model: MODEL_OK, chunks: REPLY_CHUNKS });
  for (const rawInput of ['', '{}', payload({ effort: 'max' }), payload({ occasion: 'team' }), payload({ target: 'F' }), payload({ text: ' ' })]) {
    const result = await command.handler({ rawInput, agent });
    assert.equal(result.kind, 'error', rawInput);
    assert.equal(typeof result.text, 'string');
    assert.equal(result.text.length > 0, true);
  }
  assert.equal(streamCalls.length, 0);
});

test('the command reports an unavailable model before calling the model', async () => {
  for (const model of [undefined, null, {}, { provider: '', model: '' }]) {
    const { command, streamCalls } = setup({ model, chunks: REPLY_CHUNKS });
    const result = await command.handler({
      rawInput: payload(),
      agent: { model: { current: () => model } },
    });
    assert.equal(result.kind, 'error');
    assert.match(result.text, /还没有可用模型/u);
    assert.equal(streamCalls.length, 0);
  }
});

test('provider errors become a command error with a safe user-facing message', async () => {
  const { command, agent, streamCalls } = setup({
    model: MODEL_OK,
    chunks: [
      { type: 'text-delta', index: 0, text: '【可发】\n半截' },
      { type: 'finish', reason: { kind: 'error', failure: { code: 'HTTP_429', message: 'rate exceeded' } } },
    ],
  });
  const result = await command.handler({ rawInput: payload(), agent });
  assert.equal(result.kind, 'error');
  assert.match(result.text, /限流或额度不足/u);
  assert.equal(streamCalls.length, 1);
});

test('unexpected failures are logged and replaced by a generic message', async () => {
  const { command, warnings } = setup({ model: MODEL_OK, chunks: REPLY_CHUNKS });
  const result = await command.handler({
    rawInput: payload(),
    agent: {
      model: {
        current() {
          throw new Error('SECRET_INTERNAL_STACK_DETAIL');
        },
      },
    },
  });
  assert.deepEqual(result, { kind: 'error', text: '生成回函时遇到意外错误，请再试一次。' });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'dsh-ypm-reply: 生成回函时发生未预期的错误');
  assert.match(String(warnings[0][1]), /SECRET_INTERNAL_STACK_DETAIL/u);
  assert.equal(result.text.includes('SECRET_INTERNAL_STACK_DETAIL'), false);
});

test('a missing agent or model object is handled as an error, not a crash', async () => {
  const { command } = setup({ model: MODEL_OK, chunks: REPLY_CHUNKS });
  for (const agent of [undefined, null, {}, { model: {} }]) {
    const result = await command.handler({ rawInput: payload(), agent });
    assert.equal(result.kind, 'error');
  }
});

test('HTTP generate route rejects missing or non-owner peers with 403', async () => {
  const { route, streamCalls } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });
  for (const peer of [undefined, null, {}, { principal: {} }, { principal: { kind: 'share-viewer' } }]) {
    const { res } = await invokeRoute(route, { peer, body: payload(), autoSend: false });
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.json(), { ok: false, error: '当前账号无权调用此接口。' });
  }
  assert.equal(streamCalls.length, 0);
});

test('HTTP generate route rejects non-POST methods with 405 and Allow: POST', async () => {
  const { route, streamCalls } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const { res } = await invokeRoute(route, { method, autoSend: false });
    assert.equal(res.statusCode, 405, method);
    assert.equal(res.headers.Allow, 'POST');
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.json().ok, false);
  }
  assert.equal(streamCalls.length, 0);
});

test('HTTP generate route requires application/json content-type and rejects others with 415', async () => {
  const { route, streamCalls } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });
  for (const headers of [
    {},
    { 'content-type': '' },
    { 'content-type': 'text/plain' },
    { 'content-type': 'application/x-www-form-urlencoded' },
    { 'content-type': 'multipart/form-data; boundary=abc' },
  ]) {
    const { res } = await invokeRoute(route, { headers, body: payload(), autoSend: false });
    assert.equal(res.statusCode, 415, JSON.stringify(headers));
    assert.equal(res.json().ok, false);
  }
  assert.equal(streamCalls.length, 0);

  // application/json with charset parameter must be accepted.
  const okRes = await invokeRoute(route, {
    headers: { 'content-type': 'Application/JSON; charset=utf-8' },
    body: payload(),
  });
  assert.equal(okRes.res.statusCode, 200);
  assert.equal(streamCalls.length, 1);
});

test('HTTP generate route rejects oversized Content-Length and oversized streamed bodies with 413', async () => {
  const { route, streamCalls } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });

  const headerTooBig = await invokeRoute(route, {
    headers: { 'content-type': 'application/json', 'content-length': String(plugin.MAX_HTTP_BODY_BYTES + 1) },
    autoSend: false,
  });
  assert.equal(headerTooBig.res.statusCode, 413);
  assert.equal(headerTooBig.res.json().ok, false);

  const oversized = Buffer.alloc(plugin.MAX_HTTP_BODY_BYTES + 16, 'a');
  const streamTooBig = await invokeRoute(route, { body: [oversized] });
  assert.equal(streamTooBig.res.statusCode, 413);
  assert.equal(streamTooBig.res.json().ok, false);
  assert.equal(streamCalls.length, 0);
});

test('an oversized streamed body is drained and a late stream error after 413 is absorbed', async () => {
  const { route, streamCalls } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });
  const result = await invokeRoute(route, {
    body: [Buffer.alloc(plugin.MAX_HTTP_BODY_BYTES + 16, 'a')],
  });

  assert.equal(result.res.statusCode, 413);
  assert.equal(result.req.resumed, true);
  assert.ok(result.req.listenerCount('error') >= 1);
  assert.doesNotThrow(() => result.req.emit('error', new Error('late socket error')));
  assert.equal(streamCalls.length, 0);
});

test('sendJson does not write after headers were already sent', async () => {
  const { route } = setup();
  const { req, res } = createFakeReqRes({ method: 'GET' });
  res.headersSent = true;
  await route.handler(req, res, OWNER_PEER);
  assert.equal(res.statusCode, undefined);
  assert.equal(res.headers, undefined);
});

test('HTTP generate route rejects invalid JSON and invalid contract payloads with 400', async () => {
  const { route, streamCalls } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });
  for (const body of ['', '{not-json', '[]', '{}', payload({ effort: 'max' }), payload({ text: '   ' })]) {
    const { res } = await invokeRoute(route, { body });
    assert.equal(res.statusCode, 400, body);
    const json = res.json();
    assert.equal(json.ok, false);
    assert.equal(typeof json.error, 'string');
    assert.ok(json.error.length > 0);
  }
  assert.equal(streamCalls.length, 0);
});

test('HTTP generate route prefers agentDefaultModel.currentSelection and returns 200 JSON', async () => {
  let listedProviders = false;
  const { route, streamCalls } = setup({
    defaultModel: {
      currentSelection: () => ({ provider: 'default-prov', model: 'default-mod', reasoningEffort: 'low' }),
    },
    providers: () => {
      listedProviders = true;
      return [{ id: 'other-prov' }];
    },
    modelsByProvider: { 'other-prov': [{ id: 'other-mod' }] },
  });

  const { res } = await invokeRoute(route, { body: payload({ effort: 'high' }) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.deepEqual(res.json(), { ok: true, text: '【可发】\n王哥，我确认一下排期。' });
  assert.equal(listedProviders, false, 'should not enumerate providers when default selection exists');
  assert.equal(streamCalls.length, 1);
  assert.equal(streamCalls[0].provider, 'default-prov');
  assert.equal(streamCalls[0].model, 'default-mod');
  assert.equal(streamCalls[0].reasoningEffort, 'high');
});

test('HTTP generate route falls back to llm.listProviders and listModels when default selection is absent', async () => {
  const { route, streamCalls } = setup({
    defaultModel: undefined,
    providers: [{ id: 'broken-prov' }, { id: 'empty-prov' }, { id: 'good-prov' }],
    modelsByProvider: async (providerId) => {
      if (providerId === 'broken-prov') throw new Error('provider offline');
      if (providerId === 'empty-prov') return [];
      return [
        { provider: 'good-prov', id: 'image-only', capabilities: { text: false } },
        { provider: 'good-prov', id: 'vision-only', inputModalities: ['image'] },
        { provider: 'good-prov', id: 'deepseek-chat', name: 'DeepSeek Chat', inputModalities: ['text'] },
        { provider: 'good-prov', id: 'no-input-modalities', inputModalities: [] },
      ];
    },
  });

  const { res } = await invokeRoute(route, { body: payload({ effort: 'low' }) });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true, text: '【可发】\n王哥，我确认一下排期。' });
  assert.equal(streamCalls.length, 1);
  assert.equal(streamCalls[0].provider, 'good-prov');
  assert.equal(streamCalls[0].model, 'deepseek-chat');
  assert.equal(streamCalls[0].reasoningEffort, 'low');
});

test('fallback model lookup uses the shared modality normalization', async () => {
  const { route, streamCalls } = setup({
    defaultModel: undefined,
    providers: [{ id: 'vision-prov' }],
    modelsByProvider: {
      'vision-prov': [
        { provider: 'vision-prov', id: 'upper-text', inputModality: 'TEXT' },
      ],
    },
  });

  const { res } = await invokeRoute(route, { body: payload({ effort: 'low' }) });
  assert.equal(res.statusCode, 200);
  assert.equal(streamCalls.length, 1);
  assert.equal(streamCalls[0].provider, 'vision-prov');
  assert.equal(streamCalls[0].model, 'upper-text');
});

test('fallback model lookup keeps models with empty modality declarations usable', async () => {
  const { route, streamCalls } = setup({
    defaultModel: undefined,
    providers: [{ id: 'unlabelled-prov' }],
    modelsByProvider: {
      'unlabelled-prov': [
        { provider: 'unlabelled-prov', id: 'unlabelled', inputModalities: [] },
      ],
    },
  });

  const { res } = await invokeRoute(route, { body: payload({ effort: 'low' }) });
  assert.equal(res.statusCode, 200);
  assert.equal(streamCalls.length, 1);
  assert.equal(streamCalls[0].provider, 'unlabelled-prov');
  assert.equal(streamCalls[0].model, 'unlabelled');
});

test('HTTP generate route returns 503 with friendly message when no model is available', async () => {
  const { route, streamCalls } = setup({
    defaultModel: { currentSelection: () => ({ provider: '', model: '' }) },
    providers: [],
    modelsByProvider: {},
  });
  const { res } = await invokeRoute(route, { body: payload() });
  assert.equal(res.statusCode, 503);
  const body = res.json();
  assert.equal(body.ok, false);
  assert.match(body.error, /还没有可用模型/u);
  assert.equal(streamCalls.length, 0);
});

test('HTTP generate route returns 504 when fallback model lookup times out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { route, warnings, streamCalls } = setup({
    defaultModel: undefined,
    providers: () => new Promise(() => {}),
    modelsByProvider: {},
  });
  const { req, res, sendBody } = createFakeReqRes({ body: payload({ effort: 'low' }) });
  const pending = route.handler(req, res, OWNER_PEER);
  sendBody();
  await new Promise((resolve) => setImmediate(resolve));

  t.mock.timers.tick(plugin.FALLBACK_MODEL_LOOKUP_TIMEOUT_MS - 1);
  assert.equal(res.statusCode, undefined);
  t.mock.timers.tick(1);
  await pending;

  assert.equal(res.statusCode, 504);
  assert.deepEqual(res.json(), { ok: false, error: '查询 DSH 可用模型超时，请稍后重试。' });
  assert.equal(streamCalls.length, 0);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'dsh-ypm-reply: 查询模型列表超时，已跳过自动回退');
});

test('HTTP generate route returns 502 when fallback model lookup fails', async () => {
  const { route, warnings, streamCalls } = setup({
    defaultModel: undefined,
    providers: () => {
      throw new Error('provider list unavailable');
    },
    modelsByProvider: {},
  });
  const { res } = await invokeRoute(route, { body: payload({ effort: 'low' }) });

  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.json(), { ok: false, error: '读取 DSH 模型列表失败，请稍后重试。' });
  assert.equal(streamCalls.length, 0);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'dsh-ypm-reply: 查询默认模型提供商列表失败');
  assert.match(String(warnings[0][1]), /provider list unavailable/u);
});

test('fallback model lookup shares per-provider warning dedupe while scanning', async () => {
  const warnings = [];
  const ctx = {
    get(name) {
      return name === 'llm' ? this.llm : undefined;
    },
    llm: {
      async listProviders() {
        return [{ id: 'broken' }, { id: 'broken' }, { id: 'good' }];
      },
      async listModels(providerId) {
        if (providerId === 'broken') throw new Error('provider offline');
        return [{ id: 'text-model', inputModalities: ['text'] }];
      },
    },
    logger: {
      warn(...args) {
        warnings.push(args);
      },
    },
  };

  assert.deepEqual(
    await plugin.lookupFallbackModel(ctx, undefined, 1000),
    { model: { provider: 'good', model: 'text-model' }, reason: 'found' },
  );
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /查询提供商 broken 模型列表失败/u);
});

test('fallback model lookup has a bounded wait and returns undefined on timeout', async () => {
  const warnings = [];
  const ctx = {
    get(name) {
      return name === 'llm' ? this.llm : undefined;
    },
    llm: {
      listProviders() {
        return new Promise(() => {});
      },
      listModels() {
        return new Promise(() => {});
      },
    },
    logger: {
      warn(...args) {
        warnings.push(args);
      },
    },
  };

  const result = await plugin.resolveFallbackModel(ctx, undefined, 20);
  assert.equal(result, undefined);
  assert.match(String(warnings[0]?.[0]), /超时/u);
});

test('fallback model lookup ignores non-finite and overflowing timeouts', async () => {
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (const timeoutMs of [Infinity, NaN, 2_147_483_648]) {
    const ctx = {
      get(name) {
        return name === 'llm' ? this.llm : undefined;
      },
      llm: {
        async listProviders() {
          await delay(15);
          return [{ id: 'p' }];
        },
        async listModels() {
          return [{ id: 'm', inputModalities: ['text'] }];
        },
      },
    };

    assert.deepEqual(
      await plugin.lookupFallbackModel(ctx, undefined, timeoutMs),
      { model: { provider: 'p', model: 'm' }, reason: 'found' },
      String(timeoutMs),
    );
  }
});

test('fallback model lookup clamps NaN, Infinity and overflowing timeouts to the maximum timer delay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const MAX_TIMER_DELAY_MS = 2_147_483_647;
  for (const timeoutMs of [NaN, Infinity, 2_147_483_648, null, '   ', false, [], 'abc']) {
    const warnings = [];
    const ctx = {
      get(name) {
        return name === 'llm' ? this.llm : undefined;
      },
      llm: {
        listProviders() {
          return new Promise(() => {});
        },
        listModels() {
          return new Promise(() => {});
        },
      },
      logger: {
        warn(...args) {
          warnings.push(args);
        },
      },
    };

    const pending = plugin.lookupFallbackModel(ctx, undefined, timeoutMs);
    let settled = false;
    pending.then(() => { settled = true; }, () => { settled = true; });
    t.mock.timers.tick(MAX_TIMER_DELAY_MS - 1);
    await Promise.resolve();
    assert.equal(settled, false, `hanging providers must wait until the clamped deadline for ${String(timeoutMs)}`);
    t.mock.timers.tick(1);
    assert.deepEqual(
      await pending,
      { model: undefined, reason: 'timeout' },
      String(timeoutMs),
    );
    assert.equal(warnings.length, 1, String(timeoutMs));
    assert.match(String(warnings[0][0]), /查询模型列表超时/u);
    const timeoutError = warnings[0][1];
    assert.equal(timeoutError?.name, 'LookupTimeoutError');
    assert.equal(timeoutError?.message, 'DSH 模型列表查询超时');
    assert.equal(timeoutError?.cause, undefined);
    assert.equal(String(timeoutError?.stack ?? '').includes('SECRET'), false);
  }
});

test('fallback model lookup keeps immediate timeouts for zero and negative delays', async () => {
  for (const timeoutMs of [0, -1, -Infinity]) {
    const warnings = [];
    const ctx = {
      get(name) {
        return name === 'llm' ? this.llm : undefined;
      },
      llm: {
        listProviders() {
          return new Promise(() => {});
        },
        listModels() {
          return new Promise(() => {});
        },
      },
      logger: {
        warn(...args) {
          warnings.push(args);
        },
      },
    };

    assert.deepEqual(
      await plugin.lookupFallbackModel(ctx, undefined, timeoutMs),
      { model: undefined, reason: 'timeout' },
      String(timeoutMs),
    );
    assert.match(String(warnings[0]?.[0]), /超时/u);
  }
});

test('fallback model lookup clears its deadline timer once the provider scan settles', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const scheduled = new Set();
  const cleared = new Set();
  const mockedSetTimeout = globalThis.setTimeout;
  const mockedClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, delay, ...args) => {
    const handle = mockedSetTimeout(fn, delay, ...args);
    scheduled.add(handle);
    return handle;
  };
  globalThis.clearTimeout = (handle) => {
    cleared.add(handle);
    return mockedClearTimeout(handle);
  };
  t.after(() => {
    globalThis.setTimeout = mockedSetTimeout;
    globalThis.clearTimeout = mockedClearTimeout;
  });

  const ctx = {
    get(name) {
      return name === 'llm' ? this.llm : undefined;
    },
    llm: {
      async listProviders() {
        return [{ id: 'p' }];
      },
      async listModels() {
        return [{ id: 'm', inputModalities: ['text'] }];
      },
    },
    logger: {
      warn() {},
    },
  };

  assert.deepEqual(
    await plugin.lookupFallbackModel(ctx, undefined, Infinity),
    { model: { provider: 'p', model: 'm' }, reason: 'found' },
  );
  assert.equal(scheduled.size, 2, 'each guarded provider call must arm a clamped deadline timer');
  for (const handle of scheduled) {
    assert.equal(cleared.has(handle), true, 'every deadline timer must be cleared after settling');
  }
});

test('readRequestBody accepts chunks that all arrive before the single total body deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const req = new EventEmitter();
  req.destroyed = false;
  req.readableEnded = false;
  req.complete = false;
  req.resume = () => {};

  const pending = readRequestBody(req, 1024, undefined, 'too large', 1000);
  t.mock.timers.tick(400);
  req.emit('data', Buffer.from('a'));
  t.mock.timers.tick(400);
  req.emit('data', Buffer.from('b'));
  t.mock.timers.tick(100);
  req.emit('end');
  assert.equal(await pending, 'ab');
});

test('readRequestBody decodes Uint8Array and string chunks without corrupting bytes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const req = new EventEmitter();
  req.destroyed = false;
  req.readableEnded = false;
  req.complete = false;
  req.resume = () => {};

  const pending = readRequestBody(req, 1024, undefined, 'too large', 1000);
  req.emit('data', new Uint8Array(Buffer.from('abc', 'utf8')));
  req.emit('data', '中文');
  req.emit('data', new Uint8Array(Buffer.from('，世界！', 'utf8')));
  req.emit('end');
  assert.equal(await pending, 'abc中文，世界！');
});

test('request body Buffer chunks are reused while strings and Uint8Array inputs are converted', () => {
  const source = Buffer.from('hello');
  assert.equal(toRequestBodyBuffer(source), source);
  assert.equal(toRequestBodyBuffer('中文').toString('utf8'), '中文');
  const bytes = new Uint8Array([0x68, 0x69]);
  const converted = toRequestBodyBuffer(bytes);
  assert.equal(Buffer.isBuffer(converted), true);
  assert.equal(converted.toString('utf8'), 'hi');
});

test('readRequestBody rejects a slow drip whose chunks arrive in time but outlive the absolute deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const req = new EventEmitter();
  req.destroyed = false;
  req.readableEnded = false;
  req.complete = false;
  req.resumed = false;
  req.resume = () => { req.resumed = true; };

  const pending = readRequestBody(req, 1024, undefined, 'too large', 100);
  const rejection = assert.rejects(pending, (error) => {
    assert.equal(error.name, 'RequestBodyTimeoutError');
    assert.equal(error.message, '读取请求体超时，请检查网络后重试。');
    assert.equal(error.cause, undefined);
    return true;
  });
  // Every gap is far below the 100 ms timeout window, but the request as a
  // whole must still be rejected at its single absolute deadline.
  t.mock.timers.tick(40);
  req.emit('data', Buffer.from('a'));
  t.mock.timers.tick(30);
  req.emit('data', Buffer.from('b'));
  t.mock.timers.tick(29);
  req.emit('data', Buffer.from('c'));
  t.mock.timers.tick(1);
  await rejection;
  assert.equal(req.resumed, true);
  assert.equal(req.listenerCount('data'), 0);
  assert.equal(req.listenerCount('end'), 0);
  assert.equal(req.listenerCount('close'), 0);
  assert.ok(req.listenerCount('error') >= 1);
  assert.doesNotThrow(() => req.emit('error', new Error('late socket error after body timeout')));
});

test('readRequestBody still rejects a request body when no chunk arrives before the deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const req = new EventEmitter();
  req.destroyed = false;
  req.readableEnded = false;
  req.complete = false;
  req.resumed = false;
  req.resume = () => { req.resumed = true; };

  const pending = readRequestBody(req, 1024, undefined, 'too large', 100);
  const rejection = assert.rejects(pending, (error) => {
    assert.equal(error.name, 'RequestBodyTimeoutError');
    assert.equal(error.message, '读取请求体超时，请检查网络后重试。');
    return true;
  });
  t.mock.timers.tick(99);
  assert.equal(req.resumed, false, 'must not time out before the timeout elapses');
  t.mock.timers.tick(1);
  await rejection;
  assert.equal(req.resumed, true);
  assert.equal(req.listenerCount('data'), 0);
  assert.equal(req.listenerCount('end'), 0);
  assert.equal(req.listenerCount('close'), 0);
});

test('readRequestBody clamps NaN, Infinity and overflowing timeouts instead of disabling the body timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const MAX_TIMER_DELAY_MS = 2_147_483_647;
  for (const timeoutMs of [NaN, Infinity, 2_147_483_648, null, '   ', false, [], 'abc']) {
    const req = new EventEmitter();
    req.destroyed = false;
    req.readableEnded = false;
    req.complete = false;
    req.resumed = false;
    req.resume = () => { req.resumed = true; };

    const pending = readRequestBody(req, 1024, undefined, 'too large', timeoutMs);
    const rejection = assert.rejects(pending, (error) => {
      assert.equal(error.name, 'RequestBodyTimeoutError');
      assert.equal(error.message, '读取请求体超时，请检查网络后重试。');
      assert.equal(error.cause, undefined);
      return true;
    });
    t.mock.timers.tick(MAX_TIMER_DELAY_MS - 1);
    assert.equal(req.resumed, false, `must not time out early for ${String(timeoutMs)}`);
    t.mock.timers.tick(1);
    await rejection;
    assert.equal(req.resumed, true, String(timeoutMs));
    assert.equal(req.listenerCount('data'), 0);
    assert.equal(req.listenerCount('end'), 0);
    assert.equal(req.listenerCount('close'), 0);
    assert.ok(req.listenerCount('error') >= 1);
    assert.doesNotThrow(() => req.emit('error', new Error('late socket error after body timeout')));
  }
});

test('readRequestBody treats zero and negative timeouts as an immediate timeout instead of disabling it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const timeoutMs of [0, -1]) {
    const req = new EventEmitter();
    req.destroyed = false;
    req.readableEnded = false;
    req.complete = false;
    req.resumed = false;
    req.resume = () => { req.resumed = true; };

    const pending = readRequestBody(req, 1024, undefined, 'too large', timeoutMs);
    const rejection = assert.rejects(pending, (error) => {
      assert.equal(error.name, 'RequestBodyTimeoutError');
      assert.equal(error.message, '读取请求体超时，请检查网络后重试。');
      return true;
    });
    t.mock.timers.tick(0);
    await rejection;
    assert.equal(req.resumed, true, String(timeoutMs));
  }
});

test('fallback model lookup stops promptly when the request is aborted', async () => {
  const controller = new AbortController();
  const ctx = {
    get(name) {
      return name === 'llm' ? this.llm : undefined;
    },
    llm: {
      listProviders() {
        return new Promise(() => {});
      },
      listModels() {
        return new Promise(() => {});
      },
    },
    logger: {
      warn() {},
    },
  };

  const pending = plugin.resolveFallbackModel(ctx, controller.signal, 60_000);
  queueMicrotask(() => controller.abort());
  assert.equal(await pending, undefined);
});

test('HTTP generate route propagates request abort to collectReply signal', async () => {
  let capturedSignal;
  let releaseStream;
  const { route } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    onStream: (options) => {
      capturedSignal = options.signal;
      return (async function* generate() {
        await new Promise((resolve) => {
          releaseStream = resolve;
          options.signal.addEventListener('abort', resolve, { once: true });
        });
        yield { type: 'finish', reason: { kind: 'aborted' } };
      })();
    },
  });

  const { req, res, sendBody } = createFakeReqRes({ body: payload() });
  const pending = route.handler(req, res, OWNER_PEER);
  sendBody();
  // Wait a tick for stream to start.
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(capturedSignal instanceof AbortSignal);
  assert.equal(capturedSignal.aborted, false, 'normal body end+close must not prematurely abort');

  // Simulate client disconnecting before response ends.
  res.emit('close');
  assert.equal(capturedSignal.aborted, true, 'response close before writableEnded must abort collectReply');
  releaseStream?.();
  await pending;
  assert.equal(res.writableEnded, false);
});

test('HTTP generate route converts provider errors and unexpected errors safely without leaking internals', async () => {
  const providerErr = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    chunks: [
      { type: 'finish', reason: { kind: 'error', failure: { code: 'HTTP_401', message: 'sk-secret-token invalid api key' } } },
    ],
  });
  const providerRes = await invokeRoute(providerErr.route, { body: payload() });
  assert.equal(providerRes.res.statusCode, 502);
  const providerJson = providerRes.res.json();
  assert.equal(providerJson.ok, false);
  assert.match(providerJson.error, /认证失败/u);
  assert.equal(providerJson.error.includes('sk-secret-token'), false);

  const warnings = [];
  const routes = [];
  plugin.apply({
    effect(fn) { return fn(); },
    get(name) { return name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'p', model: 'm' }) } : undefined; },
    inject(_deps, cb) {
      cb({
        effect(fn) { return fn(); },
        webServer: { register(r) { routes.push(r); return () => {}; } },
      });
    },
    skills: { register() { return () => {}; } },
    commands: { register() { return () => {}; } },
    llm: {},
    logger: { warn(...args) { warnings.push(args); } },
  });
  const internalRes = await invokeRoute(routes[0], { body: payload() });
  assert.equal(internalRes.res.statusCode, 502);
  assert.deepEqual(internalRes.res.json(), { ok: false, error: '模型运行时不可用，请检查 DSH 的模型配置后重试。' });
  assert.equal(warnings.length, 0);
  assert.equal(JSON.stringify(internalRes.res.json()).includes('stream'), false);

  const unexpectedWarnings = [];
  const unexpectedRoutes = [];
  plugin.apply({
    effect(fn) { return fn(); },
    get(name) {
      if (name === 'llm') throw new Error('SECRET_INTERNAL_STACK_DETAIL');
      return name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'p', model: 'm' }) } : undefined;
    },
    inject(_deps, cb) {
      cb({
        effect(fn) { return fn(); },
        webServer: { register(r) { unexpectedRoutes.push(r); return () => {}; } },
      });
    },
    skills: { register() { return () => {}; } },
    commands: { register() { return () => {}; } },
    get llm() { throw new Error('SECRET_INTERNAL_STACK_DETAIL'); },
    logger: { warn(...args) { unexpectedWarnings.push(args); } },
  });
  const unexpectedRes = await invokeRoute(unexpectedRoutes[0], { body: payload() });
  assert.equal(unexpectedRes.res.statusCode, 502);
  assert.deepEqual(unexpectedRes.res.json(), { ok: false, error: '模型运行时不可用，请检查 DSH 的模型配置后重试。' });
  assert.equal(unexpectedWarnings.length, 1);
  assert.equal(JSON.stringify(unexpectedRes.res.json()).includes('SECRET_INTERNAL_STACK_DETAIL'), false);
});

const SAMPLE_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]).toString('base64');

function ocrPayload(overrides = {}) {
  return JSON.stringify({
    dataBase64: SAMPLE_PNG_BASE64,
    mediaType: 'image/png',
    name: 'chat.png',
    ...overrides,
  });
}

function setupVisionOcr(overrides = {}) {
  const saved = [];
  const imageRef = {
    attachmentId: 'att-ocr-1',
    mediaType: 'image/png',
    bytes: 12,
    width: 10,
    height: 10,
    name: 'chat.png',
  };
  const base = setup({
    defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-flash' }) },
    attachments: {
      saveImage: async (input) => {
        saved.push(input);
        return imageRef;
      },
    },
    resolveModelInfo: async (provider, id) => ({
      provider,
      id,
      name: 'DeepSeek Flash',
      inputModalities: ['text', 'image'],
    }),
    chunks: [
      { type: 'text-delta', index: 0, text: '王总监：明早把报表发群里。' },
      { type: 'finish', reason: { kind: 'stop' } },
    ],
    ...overrides,
  });
  return { ...base, saved, imageRef };
}

test('HTTP ocr route enforces 403 owner check, 405 POST-only, 415 application/json, and 413 body limit', async () => {
  const { ocrRoute, streamCalls } = setupVisionOcr();

  // 403 for non-owner / missing peer.
  for (const peer of [undefined, null, {}, { principal: {} }, { principal: { kind: 'guest' } }]) {
    const { res } = await invokeRoute(ocrRoute, { peer, body: ocrPayload(), autoSend: false });
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.json(), { ok: false, error: '当前账号无权调用此接口。' });
  }

  // 405 + Allow: POST for non-POST methods.
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const { res } = await invokeRoute(ocrRoute, { method, autoSend: false });
    assert.equal(res.statusCode, 405, method);
    assert.equal(res.headers.Allow, 'POST');
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.json().ok, false);
  }

  // 415 for non-JSON content-type.
  for (const headers of [{}, { 'content-type': 'text/plain' }, { 'content-type': 'multipart/form-data' }]) {
    const { res } = await invokeRoute(ocrRoute, { headers, body: ocrPayload(), autoSend: false });
    assert.equal(res.statusCode, 415);
    assert.equal(res.json().ok, false);
  }

  // 413 for oversized Content-Length header and oversized streamed body.
  const headerTooBig = await invokeRoute(ocrRoute, {
    headers: { 'content-type': 'application/json', 'content-length': String(plugin.MAX_OCR_HTTP_BODY_BYTES + 1) },
    autoSend: false,
  });
  assert.equal(headerTooBig.res.statusCode, 413);
  assert.equal(headerTooBig.res.json().ok, false);
  assert.match(headerTooBig.res.json().error, /10 MiB/u);
  assert.match(headerTooBig.res.json().error, /15 MiB/u);

  const chunk = Buffer.alloc(4 * 1024 * 1024, 'a');
  const streamTooBig = await invokeRoute(ocrRoute, { body: [chunk, chunk, chunk, chunk] });
  assert.equal(streamTooBig.res.statusCode, 413);
  assert.equal(streamTooBig.res.json().ok, false);
  assert.match(streamTooBig.res.json().error, /15 MiB/u);

  assert.equal(streamCalls.length, 0);
});

test('HTTP ocr route returns 400 on invalid JSON, unsupported MIME, bad base64, or fake magic bytes', async () => {
  const { ocrRoute, streamCalls } = setupVisionOcr();
  for (const body of [
    '',
    '{bad-json',
    '[]',
    ocrPayload({ mediaType: 'image/svg+xml' }),
    ocrPayload({ dataBase64: '' }),
    ocrPayload({ dataBase64: 'not!valid!base64' }),
    ocrPayload({ dataBase64: Buffer.from('not a png').toString('base64') }),
    ocrPayload({ mediaType: 'image/jpeg' }),
  ]) {
    const { res } = await invokeRoute(ocrRoute, { body });
    assert.equal(res.statusCode, 400, body);
    const json = res.json();
    assert.equal(json.ok, false);
    assert.ok(typeof json.error === 'string' && json.error.length > 0);
  }
  assert.equal(streamCalls.length, 0);
});

test('HTTP ocr route returns 200 with vision engine transcription and exact ImageAttachmentRef call', async () => {
  const { ocrRoute, streamCalls, saved, imageRef } = setupVisionOcr();
  const { res } = await invokeRoute(ocrRoute, { body: ocrPayload() });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.deepEqual(res.json(), {
    ok: true,
    text: '王总监：明早把报表发群里。',
    engine: 'vision',
  });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].mediaType, 'image/png');
  assert.equal(streamCalls.length, 1);
  assert.deepEqual(streamCalls[0].messages[0].content[0], { type: 'image', attachment: imageRef });
});

test('HTTP ocr route propagates client disconnect abort to vision stream without writing a response', async () => {
  let capturedSignal;
  let releaseStream;
  const { ocrRoute } = setupVisionOcr({
    onStream: (options) => {
      capturedSignal = options.signal;
      return (async function* () {
        await new Promise((resolve) => {
          releaseStream = resolve;
          options.signal.addEventListener('abort', resolve, { once: true });
        });
        yield { type: 'finish', reason: { kind: 'aborted' } };
      })();
    },
  });

  const { req, res, sendBody } = createFakeReqRes({ body: ocrPayload() });
  const pending = ocrRoute.handler(req, res, OWNER_PEER);
  sendBody();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(capturedSignal instanceof AbortSignal);
  assert.equal(capturedSignal.aborted, false, 'normal body close must not prematurely abort');

  res.emit('close');
  assert.equal(capturedSignal.aborted, true, 'response close before writableEnded must abort OCR');
  releaseStream?.();
  await pending;
  assert.equal(res.writableEnded, false);
});

test('early-rejected requests are drained and absorb late socket errors', async () => {
  const { route: generateRoute } = setup();
  const cases = [
    { peer: { principal: { kind: 'guest' } }, autoSend: false },
    { method: 'GET', autoSend: false },
    { headers: { 'content-type': 'text/plain' }, body: payload(), autoSend: false },
    {
      headers: { 'content-type': 'application/json', 'content-length': String(plugin.MAX_HTTP_BODY_BYTES + 1) },
      autoSend: false,
    },
  ];
  for (const options of cases) {
    const result = await invokeRoute(generateRoute, options);
    assert.equal(result.req.resumed, true);
    assert.ok(result.req.listenerCount('error') >= 1);
    assert.doesNotThrow(() => result.req.emit('error', new Error('late socket error after drain')));
  }
});

test('HTTP generate keeps REQUEST_BODY_TIMEOUT_MS and ocr waits until OCR_REQUEST_BODY_TIMEOUT_MS for an idle request body', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(plugin.REQUEST_BODY_TIMEOUT_MS, 30_000);
  assert.equal(plugin.OCR_REQUEST_BODY_TIMEOUT_MS, OCR_REQUEST_BODY_TIMEOUT_MS);
  assert.ok(OCR_REQUEST_BODY_TIMEOUT_MS > plugin.REQUEST_BODY_TIMEOUT_MS);
  assert.ok(OCR_REQUEST_BODY_TIMEOUT_MS <= 120_000, 'must stay within the client OCR request timeout');
  assert.ok(
    OCR_REQUEST_BODY_TIMEOUT_MS + VISION_OCR_TIMEOUT_MS + WINRT_OCR_TIMEOUT_MS <= 120_000,
    'worst-case OCR path must fit inside the client OCR request timeout',
  );
  const generate = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });
  const ocr = setupVisionOcr();
  const routes = [
    {
      name: 'generate',
      route: generate.route,
      streamCalls: generate.streamCalls,
      warnings: generate.warnings,
      bodyTimeoutMs: plugin.REQUEST_BODY_TIMEOUT_MS,
    },
    {
      name: 'ocr',
      route: ocr.ocrRoute,
      streamCalls: ocr.streamCalls,
      warnings: ocr.warnings,
      bodyTimeoutMs: OCR_REQUEST_BODY_TIMEOUT_MS,
    },
  ];

  for (const { name, route, streamCalls, warnings, bodyTimeoutMs } of routes) {
    const { req, res } = createFakeReqRes({});
    const pending = route.handler(req, res, OWNER_PEER);
    t.mock.timers.tick(bodyTimeoutMs - 1);
    assert.equal(res.statusCode, undefined, `${name}: must not time out before the deadline`);
    t.mock.timers.tick(1);
    await pending;
    assert.equal(res.statusCode, 408, name);
    assert.equal(res.headers['Content-Type'], 'application/json; charset=utf-8');
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
    assert.deepEqual(res.json(), { ok: false, error: '读取请求体超时，请检查网络后重试。' });
    assert.equal(req.resumed, true, name);
    assert.ok(req.listenerCount('error') >= 1, name);
    assert.doesNotThrow(() => req.emit('error', new Error('late socket error after body timeout')));
    assert.equal(streamCalls.length, 0, name);
    assert.equal(warnings.length, 0, name);
  }
});

test('HTTP ocr route accepts a large body that takes longer than the generate deadline but less than the ocr deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ocrRoute, streamCalls, warnings } = setupVisionOcr();
  const { req, res } = createFakeReqRes({});
  const body = Buffer.from(ocrPayload(), 'utf8');
  const half = Math.floor(body.length / 2);
  const pending = ocrRoute.handler(req, res, OWNER_PEER);
  let settled = false;
  pending.then(() => { settled = true; }, () => { settled = true; });

  // The first half arrives only after the 30 s generate deadline would have fired.
  t.mock.timers.tick(plugin.REQUEST_BODY_TIMEOUT_MS + 1);
  assert.equal(settled, false, 'ocr body read must survive past REQUEST_BODY_TIMEOUT_MS');
  req.emit('data', new Uint8Array(body.subarray(0, half)));
  const secondChunkDelay = 10_000;
  t.mock.timers.tick(secondChunkDelay);
  req.emit('data', body.subarray(half).toString('utf8'));
  const elapsed = plugin.REQUEST_BODY_TIMEOUT_MS + 1 + secondChunkDelay;
  t.mock.timers.tick(OCR_REQUEST_BODY_TIMEOUT_MS - elapsed - 1);
  assert.equal(res.statusCode, undefined, 'must not time out before the ocr body deadline');
  req.complete = true;
  req.readableEnded = true;
  req.emit('end');
  req.emit('close');
  await pending;

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), {
    ok: true,
    text: '王总监：明早把报表发群里。',
    engine: 'vision',
  });
  assert.equal(streamCalls.length, 1);
  assert.equal(warnings.length, 0);
});

test('HTTP generate and ocr routes keep their distinct unexpected-error mapping after the shared route shell', async () => {
  const cases = [
    {
      route: (env) => env.route,
      env: () => setup({ defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }),
      logMessage: 'dsh-ypm-reply: HTTP 生成回函时发生未预期的错误',
      message: '生成回函时遇到意外错误，请再试一次。',
    },
    {
      route: (env) => env.ocrRoute,
      env: () => setupVisionOcr(),
      logMessage: 'dsh-ypm-reply: HTTP 图片识别时发生未预期的错误',
      message: '图片识别时遇到意外错误，请再试一次。',
    },
  ];

  for (const { route: pickRoute, env: buildEnv, logMessage, message } of cases) {
    const env = buildEnv();
    const route = pickRoute(env);
    const { req, res, sendBody } = createFakeReqRes({ body: '{}' });
    Object.defineProperty(req, 'destroyed', {
      configurable: true,
      get() {
        throw new Error('SECRET_INTERNAL_STACK_DETAIL');
      },
    });
    const pending = route.handler(req, res, OWNER_PEER);
    sendBody();
    await pending;
    assert.equal(res.statusCode, 500, message);
    assert.deepEqual(res.json(), { ok: false, error: message });
    assert.equal(res.json().error.includes('SECRET_INTERNAL_STACK_DETAIL'), false);
    assert.equal(env.warnings.length, 1, message);
    assert.equal(env.warnings[0][0], logMessage);
    assert.match(String(env.warnings[0][1]), /SECRET_INTERNAL_STACK_DETAIL/u);
    assert.equal(env.streamCalls.length, 0);
  }
});

test('JSON routes map validation and request-lifetime setup failures inside the shared try/finally', async () => {
  const cases = [
    {
      route: (env) => env.route,
      env: () => setup({ defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } }),
      logMessage: 'dsh-ypm-reply: HTTP 生成回函时发生未预期的错误',
      message: '生成回函时遇到意外错误，请再试一次。',
    },
    {
      route: (env) => env.ocrRoute,
      env: () => setupVisionOcr(),
      logMessage: 'dsh-ypm-reply: HTTP 图片识别时发生未预期的错误',
      message: '图片识别时遇到意外错误，请再试一次。',
    },
  ];
  const failures = [
    {
      secret: 'SECRET_VALIDATION_FAILURE',
      arm(req) {
        Object.defineProperty(req, 'headers', {
          configurable: true,
          get() {
            throw new Error('SECRET_VALIDATION_FAILURE');
          },
        });
      },
    },
    {
      secret: 'SECRET_LIFETIME_FAILURE',
      arm(req) {
        req.on = () => {
          throw new Error('SECRET_LIFETIME_FAILURE');
        };
      },
    },
  ];

  for (const { route: pickRoute, env: buildEnv, logMessage, message } of cases) {
    for (const failure of failures) {
      const env = buildEnv();
      const route = pickRoute(env);
      const { req, res } = createFakeReqRes();
      failure.arm(req);
      await assert.doesNotReject(route.handler(req, res, OWNER_PEER));
      assert.equal(res.statusCode, 500);
      assert.deepEqual(res.json(), { ok: false, error: message });
      assert.equal(res.json().error.includes(failure.secret), false);
      assert.equal(env.warnings.length, 1);
      assert.equal(env.warnings[0][0], logMessage);
      assert.match(String(env.warnings[0][1]), new RegExp(failure.secret, 'u'));
      assert.equal(env.streamCalls.length, 0);
    }
  }
});

test('lookupFallbackModel returns aborted before reading the selection or querying providers', async () => {
  let selectionReads = 0;
  let providerReads = 0;
  const controller = new AbortController();
  controller.abort();
  const result = await plugin.lookupFallbackModel({
    get(name) {
      if (name === 'agentDefaultModel') {
        return {
          currentSelection() {
            selectionReads += 1;
            return { provider: 'p', model: 'm' };
          },
        };
      }
      if (name === 'llm') {
        return {
          listProviders() {
            providerReads += 1;
            return [];
          },
          listModels() {
            providerReads += 1;
            return [];
          },
        };
      }
      return undefined;
    },
  }, controller.signal);
  assert.deepEqual(result, { model: undefined, reason: 'aborted' });
  assert.equal(selectionReads, 0);
  assert.equal(providerReads, 0);
});

test('resolveOptionalService returns undefined when reading the ctx.get property itself throws', () => {
  const warnings = [];
  const ctx = {
    get llm() {
      throw new Error('get getter blew up');
    },
    logger: {
      warn(...args) {
        warnings.push(args);
      },
    },
  };

  assert.equal(resolveOptionalService(ctx, 'llm'), undefined);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'dsh-ypm-reply: 读取可选服务 llm 失败');
  assert.match(String(warnings[0][1]), /get getter blew up/u);
});

test('resolveOptionalService reads the direct property when ctx.get is not a function', () => {
  const service = { marker: true };
  assert.equal(resolveOptionalService({ get: undefined, llm: service }, 'llm'), service);
  assert.equal(resolveOptionalService({ get: 'not-a-function', llm: service }, 'llm'), service);
  assert.equal(resolveOptionalService({ get: 42 }, 'llm'), undefined);
});

test('resolveOptionalService returns undefined when ctx.get or the direct property throws', () => {
  const warnings = [];
  const logger = {
    warn(...args) {
      warnings.push(args);
    },
  };
  const throwingGet = {
    get() {
      throw new Error('lookup failed');
    },
    logger,
  };
  const throwingDirect = {
    get: undefined,
    get llm() {
      throw new Error('direct getter blew up');
    },
    logger,
  };

  assert.equal(resolveOptionalService(throwingGet, 'llm'), undefined);
  assert.equal(resolveOptionalService(throwingDirect, 'llm'), undefined);
  assert.equal(warnings.length, 2);
  assert.equal(warnings[0][0], 'dsh-ypm-reply: 读取可选服务 llm 失败');
  assert.match(String(warnings[1][1]), /direct getter blew up/u);
  assert.equal(resolveOptionalService(undefined, 'llm'), undefined);
  assert.equal(resolveOptionalService(null, 'llm'), undefined);
  assert.equal(resolveOptionalService({}, 'llm'), undefined);
});

test('optional service helpers keep degrading when reading or calling the logger throws', () => {
  const throwingGetterCtx = {
    get() {
      throw new Error('optional service lookup failed');
    },
    get logger() {
      throw new Error('logger getter failed');
    },
  };
  assert.equal(resolveOptionalService(throwingGetterCtx, 'llm'), undefined);
  assert.deepEqual(createOcrPorts(throwingGetterCtx), {
    llm: undefined,
    attachments: undefined,
    defaultSelection: undefined,
    logger: undefined,
  });

  const throwingSelectionCtx = {
    get(name) {
      if (name === 'agentDefaultModel') {
        return {
          currentSelection() {
            throw new Error('selection failed');
          },
        };
      }
      return undefined;
    },
    get logger() {
      throw new Error('logger getter failed');
    },
  };
  assert.equal(readDefaultSelection(throwingSelectionCtx), undefined);

  const throwingWarnCtx = {
    get() {
      throw new Error('lookup failed');
    },
    logger: {
      warn() {
        throw new Error('warn failed');
      },
    },
  };
  assert.equal(resolveOptionalService(throwingWarnCtx, 'llm'), undefined);
});

test('createOcrPorts keeps usable ports when logger.warn throws', () => {
  const llm = { stream() {} };
  const attachments = { saveImage() {} };
  const ctx = {
    get(name) {
      if (name === 'llm') return llm;
      if (name === 'attachments') return attachments;
      return undefined;
    },
    logger: {
      warn() {
        throw new Error('warn failed');
      },
    },
  };
  const ports = createOcrPorts(ctx);
  assert.equal(ports.llm, llm);
  assert.equal(ports.attachments, attachments);
  assert.equal(typeof ports.logger?.warn, 'function');
  assert.doesNotThrow(() => ports.logger.warn('dsh-ypm-reply: 离线 OCR 发生未预期的错误', new Error('cause')));

  // Without a callable warn the facade stays undefined so core can fall back
  // to console.warn (recognizeWithWinRt checks typeof logger?.warn).
  assert.equal(createOcrPorts({ get() { return undefined; }, logger: {} }).logger, undefined);
  assert.equal(createOcrPorts({ get() { return undefined; } }).logger, undefined);
});

function createHostCtxWithLoggerFailure({ throwsOnRead = false, throwsOnWarn = false } = {}) {
  const commands = [];
  const ctx = {
    effect(fn) {
      return fn();
    },
    get() {
      return undefined;
    },
    skills: { register() { return () => {}; } },
    commands: {
      register(definition) {
        commands.push(definition);
        return () => {};
      },
    },
    llm: {},
  };
  if (throwsOnRead) {
    Object.defineProperty(ctx, 'logger', {
      configurable: true,
      get() {
        throw new Error('logger getter failed');
      },
    });
  } else {
    ctx.logger = {
      warn() {
        if (throwsOnWarn) throw new Error('warn failed');
      },
    };
  }
  return { ctx, commands };
}

test('apply and command error handling survive a throwing logger getter or warn', async () => {
  for (const options of [{ throwsOnRead: true }, { throwsOnWarn: true }]) {
    const { ctx, commands } = createHostCtxWithLoggerFailure(options);
    assert.doesNotThrow(() => plugin.apply(ctx));
    assert.equal(commands.length, 1);
    const result = await commands[0].handler({
      rawInput: payload(),
      agent: {
        model: {
          current() {
            throw new Error('SECRET_INTERNAL_STACK_DETAIL');
          },
        },
      },
    });
    assert.deepEqual(result, { kind: 'error', text: '生成回函时遇到意外错误，请再试一次。' });
  }
});

test('lookupFallbackModel degrades safely when reading or calling the logger throws', async () => {
  const cases = [
    {
      ctx: {
        get(name) {
          if (name === 'llm') {
            return {
              listProviders() {
                throw new Error('provider list unavailable');
              },
              listModels() {
                return [];
              },
            };
          }
          return undefined;
        },
        get logger() {
          throw new Error('logger getter failed');
        },
      },
      expected: { model: undefined, reason: 'error' },
    },
    {
      ctx: {
        get(name) {
          if (name === 'llm') {
            return {
              async listProviders() {
                return [{ id: 'broken-prov' }];
              },
              async listModels() {
                throw new Error('provider offline');
              },
            };
          }
          return undefined;
        },
        logger: {
          warn() {
            throw new Error('warn failed');
          },
        },
      },
      expected: { model: undefined, reason: 'error' },
    },
  ];
  for (const { ctx, expected } of cases) {
    assert.deepEqual(await plugin.lookupFallbackModel(ctx, undefined, 1000), expected);
  }
});

test('HTTP route unexpected-error mapping survives a throwing logger', async () => {
  const routes = [];
  plugin.apply({
    effect(fn) { return fn(); },
    get(name) {
      return name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'p', model: 'm' }) } : undefined;
    },
    inject(_deps, cb) {
      cb({
        effect(fn) { return fn(); },
        webServer: { register(r) { routes.push(r); return () => {}; } },
      });
    },
    skills: { register() { return () => {}; } },
    commands: { register() { return () => {}; } },
    llm: {},
    logger: {
      warn() {
        throw new Error('warn failed');
      },
    },
  });
  const { req, res, sendBody } = createFakeReqRes({ body: '{}' });
  Object.defineProperty(req, 'destroyed', {
    configurable: true,
    get() {
      throw new Error('SECRET_INTERNAL_STACK_DETAIL');
    },
  });
  const pending = routes[0].handler(req, res, OWNER_PEER);
  sendBody();
  await pending;
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.json(), { ok: false, error: '生成回函时遇到意外错误，请再试一次。' });
});

test('403/405/415/413 early rejections send Connection: close and destroy req only after the JSON response flushes', async () => {
  const { route } = setup();
  const cases = [
    { name: '403 non-owner', peer: { principal: { kind: 'guest' } }, expectedStatus: 403 },
    { name: '405 method', method: 'GET', expectedStatus: 405 },
    { name: '415 content-type', headers: { 'content-type': 'text/plain' }, expectedStatus: 415 },
    {
      name: '413 content-length',
      headers: { 'content-type': 'application/json', 'content-length': String(plugin.MAX_HTTP_BODY_BYTES + 1) },
      expectedStatus: 413,
    },
  ];

  for (const entry of cases) {
    const events = [];
    const { req, res } = createFakeReqRes(entry);
    let flushCallback;
    req.destroy = () => {
      req.destroyed = true;
      events.push('destroy');
    };
    res.writeHead = (statusCode, responseHeaders = {}) => {
      res.statusCode = statusCode;
      res.headers = responseHeaders;
      events.push('writeHead');
    };
    res.end = (chunk, callback) => {
      if (chunk !== undefined) {
        res.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      }
      res.writableEnded = true;
      events.push('end');
      flushCallback = callback;
    };

    const peer = entry.peer ?? OWNER_PEER;
    await route.handler(req, res, peer);
    assert.equal(res.statusCode, entry.expectedStatus, entry.name);
    assert.equal(res.headers.Connection, 'close', entry.name);
    assert.equal(res.json().ok, false, entry.name);
    assert.equal(req.destroyed, false, `${entry.name}: must not destroy req before response finishes flushing`);
    assert.deepEqual(events, ['writeHead', 'end'], entry.name);
    assert.equal(typeof flushCallback, 'function', entry.name);

    flushCallback();
    assert.equal(req.destroyed, true, `${entry.name}: req is destroyed once response flushes`);
    assert.deepEqual(events, ['writeHead', 'end', 'destroy'], entry.name);
    assert.equal(req.listenerCount('data'), 0, entry.name);
    assert.equal(req.listenerCount('end'), 0, entry.name);
    assert.equal(req.listenerCount('close'), 0, entry.name);
    assert.ok(req.listenerCount('error') >= 1, entry.name);
    assert.doesNotThrow(() => req.emit('error', new Error('late socket error after destroy')), entry.name);
  }
});

test('408 timeout and 413 streamed oversize bound draining by MAX_DRAIN_BYTES and DRAIN_TIMEOUT_MS while response flushes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { route } = setup({
    defaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  });

  // 1. 413 streamed oversize: if client keeps flooding beyond MAX_DRAIN_BYTES
  // before res.end finishes flushing, req is destroyed immediately.
  {
    const { req, res } = createFakeReqRes();
    let flushCallback;
    res.end = (chunk, callback) => {
      if (chunk !== undefined) {
        res.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      }
      res.writableEnded = true;
      flushCallback = callback;
    };
    const pending = route.handler(req, res, OWNER_PEER);
    req.emit('data', Buffer.alloc(plugin.MAX_HTTP_BODY_BYTES + 16, 'a'));
    await pending;

    assert.equal(res.statusCode, 413);
    assert.equal(res.headers.Connection, 'close');
    assert.equal(res.json().ok, false);
    assert.equal(req.destroyed, false, 'not destroyed while within drain budget before flush');

    req.emit('data', Buffer.alloc(MAX_DRAIN_BYTES, 'b'));
    assert.equal(req.destroyed, false, 'exact MAX_DRAIN_BYTES stays within budget');
    req.emit('data', Buffer.alloc(1, 'c'));
    assert.equal(req.destroyed, true, 'exceeding MAX_DRAIN_BYTES destroys req immediately');
    assert.equal(req.listenerCount('data'), 0);
    assert.ok(req.listenerCount('error') >= 1);
    assert.doesNotThrow(() => req.emit('error', new Error('late error after byte-capped destroy')));
    // Late flush callback remains an idempotent no-op.
    assert.doesNotThrow(() => flushCallback?.());
  }

  // 2. 408 body timeout: if res.end does not flush and client stalls, req is
  // destroyed once DRAIN_TIMEOUT_MS elapses instead of waiting indefinitely.
  {
    const { req, res } = createFakeReqRes();
    res.end = (chunk) => {
      if (chunk !== undefined) {
        res.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      }
      res.writableEnded = true;
    };
    const pending = route.handler(req, res, OWNER_PEER);
    t.mock.timers.tick(plugin.REQUEST_BODY_TIMEOUT_MS);
    await pending;

    assert.equal(res.statusCode, 408);
    assert.equal(res.headers.Connection, 'close');
    assert.equal(req.destroyed, false, 'not destroyed before drain timeout elapses');

    t.mock.timers.tick(DRAIN_TIMEOUT_MS - 1);
    assert.equal(req.destroyed, false);
    t.mock.timers.tick(1);
    assert.equal(req.destroyed, true, 'drain timeout destroys stalled 408 request');
    assert.equal(req.listenerCount('data'), 0);
    assert.equal(req.listenerCount('end'), 0);
    assert.equal(req.listenerCount('close'), 0);
    assert.ok(req.listenerCount('error') >= 1);
    assert.doesNotThrow(() => req.emit('error', new Error('late error after drain timeout destroy')));
  }

  // 3. Standalone readRequestBody timeout/oversize arms a bounded fallback
  // destroy timer so callers that never send a response still cannot drain forever.
  for (const mode of ['timeout', 'oversize']) {
    const req = new EventEmitter();
    req.destroyed = false;
    req.readableEnded = false;
    req.complete = false;
    req.resumed = false;
    req.resume = () => { req.resumed = true; };
    req.destroy = () => { req.destroyed = true; };

    const pending = readRequestBody(req, 16, undefined, 'too large', 100);
    const rejection = assert.rejects(pending);
    if (mode === 'timeout') {
      t.mock.timers.tick(100);
    } else {
      req.emit('data', Buffer.alloc(32, 'x'));
    }
    await rejection;
    assert.equal(req.destroyed, false, `${mode}: waits briefly so a caller can flush an HTTP error`);
    t.mock.timers.tick(DRAIN_TIMEOUT_MS - 1);
    assert.equal(req.destroyed, false, mode);
    t.mock.timers.tick(1);
    assert.equal(req.destroyed, true, `${mode}: fallback destroy bounds standalone drain`);
    assert.doesNotThrow(() => req.emit('error', new Error('late standalone error')));
  }
});
