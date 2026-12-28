import assert from 'node:assert/strict';
import test from 'node:test';
import * as coreOcr from '../core/ocr.js';
import * as libOcr from '../lib/ocr.js';
import {
  OCR_SYSTEM_PROMPT,
  createCompatPorts,
  hasVisionModalities,
  normalizeModelSelection,
  recognizeImage,
  recognizeWithVision,
  resolveVisionModel,
  scanProviderModels,
  toProviderId,
} from '../lib/ocr.js';

const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d,
]);
const IMAGE = { bytes: PNG_BYTES, mediaType: 'image/png', name: 'chat.png' };
const VISION_TEXT = '视觉识别结果';
const SCANNED = { provider: 'scan-provider', model: 'vl-scan' };

function createFixture() {
  const calls = {
    resolveModelInfo: [],
    listProviders: 0,
    listModels: [],
    stream: [],
    saveImage: [],
  };
  const imageRef = {
    attachmentId: 'att-1',
    mediaType: 'image/png',
    bytes: PNG_BYTES.byteLength,
    width: 1,
    height: 1,
    name: 'chat.png',
  };
  const llm = {
    resolveModelInfo: async (provider, model) => {
      calls.resolveModelInfo.push({ provider, model });
      return { provider, id: model, inputModalities: ['text', 'image'] };
    },
    listProviders: async () => {
      calls.listProviders += 1;
      return [{ id: 'scan-provider' }];
    },
    listModels: async (providerId) => {
      calls.listModels.push(providerId);
      return [
        { provider: providerId, id: 'text-only', inputModalities: ['text'] },
        { provider: providerId, id: 'vl-scan', inputModalities: ['text', 'image'] },
      ];
    },
    stream: (options) => {
      calls.stream.push(options);
      return (async function* streamResponse() {
        yield { type: 'text-delta', index: 0, text: VISION_TEXT };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })();
    },
  };
  const attachments = {
    saveImage: async (input) => {
      calls.saveImage.push(input);
      return imageRef;
    },
  };
  return { calls, imageRef, llm, attachments };
}

function cordisCtx(fixture, selection) {
  return {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => selection };
      if (name === 'llm') return fixture.llm;
      if (name === 'attachments') return fixture.attachments;
      return undefined;
    },
  };
}

function buildEntryCases() {
  return [
    {
      name: 'explicit options.ports with defaultSelection',
      expected: { provider: 'explicit', model: 'vl-explicit' },
      build() {
        const f = createFixture();
        return {
          f,
          args: {
            ports: {
              llm: f.llm,
              attachments: f.attachments,
              defaultSelection: { provider: 'explicit', model: 'vl-explicit' },
            },
            image: IMAGE,
          },
        };
      },
    },
    {
      name: 'explicit options.ports without defaultSelection (llm/attachments/logger only)',
      expected: SCANNED,
      build() {
        const f = createFixture();
        return {
          f,
          args: {
            ports: { llm: f.llm, attachments: f.attachments, logger: { warn() {} } },
            image: IMAGE,
          },
        };
      },
    },
    {
      name: 'ctx.ports wrapper without get/defaultSelection',
      expected: SCANNED,
      build() {
        const f = createFixture();
        return { f, args: { ctx: { ports: { llm: f.llm, attachments: f.attachments } }, image: IMAGE } };
      },
    },
    {
      name: 'ctx.ports wrapper with defaultSelection',
      expected: { provider: 'ctx-ports', model: 'vl-ctx-ports' },
      build() {
        const f = createFixture();
        return {
          f,
          args: {
            ctx: {
              ports: {
                llm: f.llm,
                attachments: f.attachments,
                defaultSelection: { provider: 'ctx-ports', model: 'vl-ctx-ports' },
              },
            },
            image: IMAGE,
          },
        };
      },
    },
    {
      name: 'ctx.ports takes precedence over a get-shaped ctx',
      expected: { provider: 'ports-precedence', model: 'vl-ports-precedence' },
      build() {
        const f = createFixture();
        return {
          f,
          args: {
            ctx: {
              get() { throw new Error('ctx.get must not be used when ctx.ports is present'); },
              ports: {
                llm: f.llm,
                attachments: f.attachments,
                defaultSelection: { provider: 'ports-precedence', model: 'vl-ports-precedence' },
              },
            },
            image: IMAGE,
          },
        };
      },
    },
    {
      name: 'Cordis-like ctx with get',
      expected: { provider: 'cordis', model: 'vl-cordis' },
      build() {
        const f = createFixture();
        return {
          f,
          args: { ctx: cordisCtx(f, { provider: 'cordis', model: 'vl-cordis' }), image: IMAGE },
        };
      },
    },
    {
      name: 'plain direct ctx {llm, attachments, agentDefaultModel}',
      expected: { provider: 'plain', model: 'vl-plain' },
      build() {
        const f = createFixture();
        return {
          f,
          args: {
            ctx: {
              llm: f.llm,
              attachments: f.attachments,
              agentDefaultModel: { currentSelection: () => ({ provider: 'plain', model: 'vl-plain' }) },
            },
            image: IMAGE,
          },
        };
      },
    },
    {
      name: 'direct ports object as options (with defaultSelection)',
      expected: { provider: 'direct-ports', model: 'vl-direct' },
      build() {
        const f = createFixture();
        return {
          f,
          args: {
            llm: f.llm,
            attachments: f.attachments,
            defaultSelection: { provider: 'direct-ports', model: 'vl-direct' },
            image: IMAGE,
          },
        };
      },
    },
    {
      name: 'direct ports object as options without defaultSelection',
      expected: SCANNED,
      build() {
        const f = createFixture();
        return {
          f,
          args: { llm: f.llm, attachments: f.attachments, logger: { warn() {} }, image: IMAGE },
        };
      },
    },
    {
      name: 'direct plain ctx as options',
      expected: { provider: 'plain-direct', model: 'vl-plain-direct' },
      build() {
        const f = createFixture();
        return {
          f,
          args: {
            llm: f.llm,
            attachments: f.attachments,
            agentDefaultModel: { currentSelection: () => ({ provider: 'plain-direct', model: 'vl-plain-direct' }) },
            image: IMAGE,
          },
        };
      },
    },
  ];
}

test('recognizeWithVision and recognizeImage resolve every supported entry shape and call llm', async () => {
  for (const entry of buildEntryCases()) {
    const engines = [
      ['recognizeWithVision', (args) => recognizeWithVision(args)],
      ['recognizeImage', (args) => recognizeImage({
        ...args,
        runWinRt: async () => { throw new Error('vision success must not fall back to WinRT'); },
      })],
    ];
    for (const [engineName, run] of engines) {
      const { f, args } = entry.build();
      const label = `${entry.name} [${engineName}]`;
      const result = await run(args);
      assert.deepEqual(result, { ok: true, text: VISION_TEXT, engine: 'vision' }, label);
      assert.equal(f.calls.saveImage.length, 1, `${label}: should save the image once`);
      assert.equal(f.calls.saveImage[0].mediaType, 'image/png', `${label}: saveImage mediaType`);
      assert.equal(
        Buffer.compare(Buffer.from(f.calls.saveImage[0].data), Buffer.from(PNG_BYTES)),
        0,
        `${label}: saveImage bytes`,
      );
      assert.equal(f.calls.stream.length, 1, `${label}: should call llm.stream once`);
      const request = f.calls.stream[0];
      assert.equal(request.provider, entry.expected.provider, `${label}: provider`);
      assert.equal(request.model, entry.expected.model, `${label}: model`);
      assert.equal(request.system, OCR_SYSTEM_PROMPT, `${label}: system prompt`);
    }
  }
});

test('resolveVisionModel resolves ctx.ports, direct ports, Cordis ctx and plain direct ctx consistently', async () => {
  {
    const f = createFixture();
    const result = await resolveVisionModel({ ports: { llm: f.llm, attachments: f.attachments } });
    assert.deepEqual(result, SCANNED, 'ctx.ports without get/defaultSelection should scan providers');
    assert.equal(f.calls.resolveModelInfo.length, 0, 'ctx.ports must be used directly, not rebuilt');
    assert.deepEqual(f.calls.listModels, ['scan-provider']);
  }
  {
    const f = createFixture();
    const result = await resolveVisionModel({
      ports: {
        llm: f.llm,
        attachments: f.attachments,
        defaultSelection: { provider: 'ctx-ports', model: 'vl-ctx-ports' },
      },
    });
    assert.deepEqual(result, { provider: 'ctx-ports', model: 'vl-ctx-ports' });
    assert.deepEqual(f.calls.resolveModelInfo, [{ provider: 'ctx-ports', model: 'vl-ctx-ports' }]);
  }
  {
    const f = createFixture();
    const result = await resolveVisionModel({ llm: f.llm, logger: { warn() {} } });
    assert.deepEqual(result, SCANNED, 'direct ports without defaultSelection must be used as-is');
    assert.equal(f.calls.resolveModelInfo.length, 0);
  }
  {
    const f = createFixture();
    const result = await resolveVisionModel({
      llm: f.llm,
      defaultSelection: { provider: 'direct', model: 'vl-direct' },
    });
    assert.deepEqual(result, { provider: 'direct', model: 'vl-direct' });
    assert.deepEqual(f.calls.resolveModelInfo, [{ provider: 'direct', model: 'vl-direct' }]);
  }
  {
    const f = createFixture();
    const result = await resolveVisionModel(cordisCtx(f, { provider: 'cordis', model: 'vl-cordis' }));
    assert.deepEqual(result, { provider: 'cordis', model: 'vl-cordis' });
  }
  {
    const f = createFixture();
    const result = await resolveVisionModel({
      llm: f.llm,
      agentDefaultModel: { currentSelection: () => ({ provider: 'plain', model: 'vl-plain' }) },
    });
    assert.deepEqual(result, { provider: 'plain', model: 'vl-plain' });
    assert.deepEqual(f.calls.resolveModelInfo, [{ provider: 'plain', model: 'vl-plain' }]);
  }
});

test('recognizeImage tolerates a Cordis ctx that rejects direct property reads', async () => {
  const f = createFixture();
  const base = cordisCtx(f, { provider: 'proxy-ctx', model: 'vl-proxy' });
  const directReads = [];
  const ctx = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'ports' || prop === 'attachments') {
        directReads.push(String(prop));
        throw new Error(`unexpected direct read of ${String(prop)}`);
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  const result = await recognizeImage({
    ctx,
    image: IMAGE,
    runWinRt: async () => { throw new Error('vision success must not fall back to WinRT'); },
  });
  assert.deepEqual(result, { ok: true, text: VISION_TEXT, engine: 'vision' });
  // Only the guarded ctx.ports probe may touch the proxy directly; services
  // (llm, attachments) must be resolved through ctx.get().
  assert.deepEqual(directReads, ['ports']);
  assert.equal(f.calls.stream[0].provider, 'proxy-ctx');
  assert.equal(f.calls.stream[0].model, 'vl-proxy');
});

test('bare Cordis proxies passed directly as options reach the ctx.get() fallback', async () => {
  for (const invoke of [recognizeWithVision, recognizeImage]) {
    const f = createFixture();
    const base = Object.assign(cordisCtx(f, { provider: 'bare-proxy', model: 'vl-bare' }), {
      image: IMAGE,
      runWinRt: async () => { throw new Error('vision success must not fall back to WinRT'); },
    });
    const directReads = [];
    const ctx = new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === 'ports' || prop === 'attachments') {
          directReads.push(String(prop));
          throw new Error(`unexpected direct read of ${String(prop)}`);
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const result = await invoke(ctx);
    assert.deepEqual(result, { ok: true, text: VISION_TEXT, engine: 'vision' });
    assert.equal(f.calls.stream[0].provider, 'bare-proxy');
    assert.equal(f.calls.stream[0].model, 'vl-bare');
    assert.deepEqual(directReads, ['ports', 'ports']);
  }
});

test('lib/ocr.js re-exports the full core surface and shadows the three compat wrappers', () => {
  for (const name of ['toProviderId', 'normalizeModelSelection', 'scanProviderModels']) {
    assert.equal(typeof libOcr[name], 'function', `missing lib re-export: ${name}`);
    assert.strictEqual(libOcr[name], coreOcr[name], `lib re-export drifted from core: ${name}`);
  }
  for (const name of ['resolveVisionModel', 'recognizeWithVision', 'recognizeImage']) {
    assert.equal(typeof libOcr[name], 'function', `missing lib wrapper: ${name}`);
    assert.notStrictEqual(libOcr[name], coreOcr[name], `wrapper must shadow the star export: ${name}`);
  }
  for (const name of [
    'MAX_OCR_IMAGE_BYTES',
    'MAX_OCR_HTTP_BODY_BYTES',
    'ALLOWED_OCR_MEDIA_TYPES',
    'VISION_OCR_TIMEOUT_MS',
    'WINRT_OCR_TIMEOUT_MS',
    'OCR_SYSTEM_PROMPT',
    'OCR_USER_PROMPT',
    'OcrAbortedError',
    'detectImageMediaType',
    'parseOcrPayload',
    'normalizeOcrText',
    'normalizeModelModalities',
    'hasVisionModalities',
    'recognizeWithWinRt',
  ]) {
    assert.strictEqual(libOcr[name], coreOcr[name], `lib export drifted from core: ${name}`);
  }
  for (const name of Object.keys(coreOcr)) {
    assert.ok(name in libOcr, `lib is missing core export: ${name}`);
  }
});

test('lib/ocr.js exposes working toProviderId, normalizeModelSelection, and scanProviderModels helpers', async () => {
  assert.equal(toProviderId('  deepseek  '), 'deepseek');
  assert.equal(toProviderId({ id: '  provider-1  ' }), 'provider-1');
  assert.equal(toProviderId(undefined), '');

  assert.deepEqual(normalizeModelSelection({ provider: ' p ', model: ' m ' }), { provider: 'p', model: 'm' });
  assert.equal(normalizeModelSelection({ provider: 'p', model: '   ' }), undefined);
  assert.equal(normalizeModelSelection(null), undefined);

  const scanned = await scanProviderModels({
    listProviders: async () => [{ id: 'text-p' }, { id: 'vision-p' }],
    listModels: async (providerId) => (providerId === 'vision-p'
      ? [
        { id: 'text-only', inputModalities: ['text'] },
        { id: 'vl', inputModalities: ['text', 'image'] },
      ]
      : [{ id: 't', inputModalities: ['text'] }]),
    accept: hasVisionModalities,
  });
  assert.deepEqual(scanned, { status: 'found', model: { provider: 'vision-p', model: 'vl' } });
  assert.deepEqual(await scanProviderModels({ accept: hasVisionModalities }), { status: 'unavailable' });
});

test('createCompatPorts remains exported and adapts a plain direct ctx', async () => {
  const llm = {};
  const selection = { provider: 'p', model: 'm' };
  const ports = await createCompatPorts({
    llm,
    agentDefaultModel: { currentSelection: () => selection },
  });
  assert.equal(ports.llm, llm);
  assert.deepEqual(ports.defaultSelection, selection);
  assert.equal(ports.attachments, undefined);
});

test('arrays and non-ports values in ctx.ports are never forwarded to core as ports', async () => {
  const arrayPortsWithServices = (f) => Object.assign([], {
    llm: f.llm,
    attachments: f.attachments,
    defaultSelection: { provider: 'array-ports', model: 'vl-array' },
  });

  // Sanity check: the core duck-types its ports argument, so this service-bearing
  // array would work if the compatibility layer forwarded it unchanged.
  {
    const f = createFixture();
    const coreOutcome = await coreOcr.recognizeWithVision({
      ports: arrayPortsWithServices(f),
      image: IMAGE,
    });
    assert.deepEqual(coreOutcome, { ok: true, text: VISION_TEXT, engine: 'vision' });
  }

  // A service-bearing array in ctx.ports must be ignored and the surrounding
  // ctx must go through the adaptation path instead of the array acting as ports.
  {
    const f = createFixture();
    const outcome = await recognizeWithVision({
      ctx: { ports: arrayPortsWithServices(f) },
      image: IMAGE,
    });
    assert.deepEqual(outcome, { ok: false, reason: 'vision-unavailable' });
    assert.equal(f.calls.stream.length, 0, 'array ctx.ports must not reach llm.stream');
    assert.equal(f.calls.saveImage.length, 0, 'array ctx.ports must not reach attachments.saveImage');
  }
  {
    const f = createFixture();
    const outcome = await recognizeImage({
      ctx: { ports: arrayPortsWithServices(f) },
      image: IMAGE,
      runWinRt: async () => ({ ok: true, text: '离线识别结果', engine: 'winrt-ocr' }),
    });
    assert.deepEqual(outcome, {
      ok: true,
      text: '离线识别结果',
      engine: 'winrt-ocr',
      fallbackReason: 'vision-unavailable',
    });
    assert.equal(f.calls.stream.length, 0, 'array ctx.ports must not reach llm.stream');
    assert.equal(f.calls.saveImage.length, 0, 'array ctx.ports must not reach attachments.saveImage');
  }

  // options.ports must pass the same isPortsObject guard as ctx.ports; a
  // service-bearing array must not bypass it and reach core as explicit ports.
  {
    const f = createFixture();
    const outcome = await recognizeWithVision({
      ports: arrayPortsWithServices(f),
      image: IMAGE,
    });
    assert.deepEqual(outcome, { ok: false, reason: 'vision-unavailable' });
    assert.equal(f.calls.stream.length, 0, 'array options.ports must not reach llm.stream');
    assert.equal(f.calls.saveImage.length, 0, 'array options.ports must not reach attachments.saveImage');
  }
  {
    const f = createFixture();
    const outcome = await recognizeImage({
      ports: arrayPortsWithServices(f),
      image: IMAGE,
      runWinRt: async () => ({ ok: true, text: '离线识别结果', engine: 'winrt-ocr' }),
    });
    assert.deepEqual(outcome, {
      ok: true,
      text: '离线识别结果',
      engine: 'winrt-ocr',
      fallbackReason: 'vision-unavailable',
    });
    assert.equal(f.calls.stream.length, 0, 'array options.ports must not reach llm.stream');
    assert.equal(f.calls.saveImage.length, 0, 'array options.ports must not reach attachments.saveImage');
  }

  // A Cordis-shaped ctx carrying an array ports property must still be adapted
  // through ctx.get() rather than using the array as ports.
  {
    const f = createFixture();
    const ctx = {
      ...cordisCtx(f, { provider: 'cordis-with-array-ports', model: 'vl-cordis' }),
      ports: [],
    };
    assert.deepEqual(
      await resolveVisionModel(ctx),
      { provider: 'cordis-with-array-ports', model: 'vl-cordis' },
      'resolveVisionModel must adapt the Cordis ctx instead of using its array ports',
    );
    const outcome = await recognizeWithVision({ ctx, image: IMAGE });
    assert.deepEqual(outcome, { ok: true, text: VISION_TEXT, engine: 'vision' });
    assert.equal(f.calls.stream.length, 1);
    assert.equal(f.calls.stream[0].provider, 'cordis-with-array-ports');
    assert.equal(f.calls.stream[0].model, 'vl-cordis');
  }

  // The same holds for other non-ports values under ctx.ports: only objects
  // passing the ports-object rule (non-null, non-array, no get, no
  // agentDefaultModel, at least one ports key) are taken as-is; otherwise the
  // Cordis ctx is adapted via ctx.get().
  {
    const f = createFixture();
    const ctx = {
      ...cordisCtx(f, { provider: 'cordis-with-non-ports', model: 'vl-cordis' }),
      ports: { note: 'not a ports object' },
    };
    assert.deepEqual(
      await resolveVisionModel(ctx),
      { provider: 'cordis-with-non-ports', model: 'vl-cordis' },
    );
  }

  // Top-level array inputs are adapted, never treated as ports.
  assert.deepEqual(
    await recognizeWithVision([]),
    { ok: false, reason: 'vision-unavailable' },
    'top-level array options must be adapted, not used as ports',
  );
  assert.equal(await resolveVisionModel([]), undefined, 'top-level array options must not resolve a model');
});
