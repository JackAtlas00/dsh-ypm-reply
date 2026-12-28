import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PluginInputError } from '../lib/contract.js';
import {
  ALLOWED_OCR_MEDIA_TYPES,
  MAX_OCR_IMAGE_BYTES,
  MAX_OCR_HTTP_BODY_BYTES,
  OCR_SYSTEM_PROMPT,
  OCR_USER_PROMPT,
  OcrAbortedError,
  detectImageMediaType,
  normalizeOcrText,
  parseOcrPayload,
  recognizeImage,
  recognizeWithVision,
  recognizeWithWinRt,
  resolveVisionModel,
} from '../lib/ocr.js';
import {
  boundedOcrTimeoutMs,
  createModelScanner,
  hasVisionModalities,
  isUsableTextModelEntry,
  MAX_TIMER_DELAY_MS,
  normalizeModelModalities,
  recognizeWithVision as recognizeWithVisionWithPorts,
  resolveVisionModel as resolveVisionModelWithPorts,
  scanProviderModels,
} from '../core/ocr.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const GIF89A_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
const GIF87A_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x37, 0x61, 0x01, 0x00]);
const WEBP_BYTES = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

function toBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function makeImage(bytes = PNG_BYTES, mediaType = 'image/png', name = 'chat.png') {
  return { bytes, mediaType, name };
}

function createMockSpawn({ stdout = '', stderr = '', exitCode = 0, delayMs = 0, spawnError = null, onSpawn } = {}) {
  return (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
    };
    onSpawn?.({ command, args, options, child });
    const emitResult = () => {
      if (child.killed) return;
      if (spawnError) {
        child.emit('error', spawnError);
        return;
      }
      if (stdout) child.stdout.emit('data', Buffer.from(stdout, 'utf8'));
      if (stderr) child.stderr.emit('data', Buffer.from(stderr, 'utf8'));
      child.emit('close', exitCode);
    };
    if (delayMs > 0) {
      const timer = setTimeout(emitResult, delayMs);
      timer.unref?.();
    } else {
      queueMicrotask(emitResult);
    }
    return child;
  };
}

test('detectImageMediaType identifies PNG, JPEG, GIF, and WebP magic bytes only', () => {
  assert.equal(detectImageMediaType(PNG_BYTES), 'image/png');
  assert.equal(detectImageMediaType(JPEG_BYTES), 'image/jpeg');
  assert.equal(detectImageMediaType(GIF89A_BYTES), 'image/gif');
  assert.equal(detectImageMediaType(GIF87A_BYTES), 'image/gif');
  assert.equal(detectImageMediaType(WEBP_BYTES), 'image/webp');
  assert.equal(detectImageMediaType(Buffer.from('<html>not an image</html>')), undefined);
  assert.equal(detectImageMediaType(Uint8Array.from([0x89, 0x50])), undefined);
});

test('parseOcrPayload validates and decodes all four allowed image types and sanitizes name', () => {
  assert.deepEqual(ALLOWED_OCR_MEDIA_TYPES, ['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  assert.equal(MAX_OCR_IMAGE_BYTES, 10 * 1024 * 1024);

  const cases = [
    ['image/png', PNG_BYTES],
    ['IMAGE/JPEG', JPEG_BYTES],
    ['image/webp', WEBP_BYTES],
    ['image/gif', GIF89A_BYTES],
  ];
  for (const [mediaType, bytes] of cases) {
    const parsed = parseOcrPayload(JSON.stringify({
      dataBase64: toBase64(bytes),
      mediaType,
      name: 'C:\\Users\\secret\\folder\\screenshot.png',
    }));
    assert.equal(parsed.mediaType, mediaType.toLowerCase());
    assert.deepEqual(Buffer.from(parsed.bytes), Buffer.from(bytes));
    assert.equal(parsed.name, 'screenshot.png');
  }

  // Plain object input is also accepted.
  const fromObject = parseOcrPayload({
    dataBase64: toBase64(PNG_BYTES),
    mediaType: 'image/png',
    name: '../../evil\u0000name.png',
  });
  assert.equal(fromObject.name, 'evilname.png');
});

test('parseOcrPayload truncates long names by code point without splitting surrogate pairs', () => {
  const parsed = parseOcrPayload({
    dataBase64: toBase64(PNG_BYTES),
    mediaType: 'image/png',
    name: `${'a'.repeat(119)}😀tail.png`,
  });
  assert.equal(parsed.name, `${'a'.repeat(119)}😀`);
  assert.equal(parsed.name.length, 121, 'the kept emoji occupies two UTF-16 code units');
  assert.equal(parsed.name.isWellFormed(), true);
});

test('parseOcrPayload rejects invalid JSON, bad MIME, bad base64, oversized images, and header mismatches', () => {
  const invalidPayloads = [
    '',
    'not-json',
    '[]',
    'null',
    JSON.stringify({ dataBase64: toBase64(PNG_BYTES), mediaType: 'image/svg+xml' }),
    JSON.stringify({ dataBase64: toBase64(PNG_BYTES), mediaType: 'application/pdf' }),
    JSON.stringify({ dataBase64: '', mediaType: 'image/png' }),
    JSON.stringify({ dataBase64: '   ', mediaType: 'image/png' }),
    JSON.stringify({ dataBase64: 'not!base64!', mediaType: 'image/png' }),
    JSON.stringify({ dataBase64: 'abc', mediaType: 'image/png' }),
    JSON.stringify({ dataBase64: Buffer.from('plain text payload').toString('base64'), mediaType: 'image/png' }),
    JSON.stringify({ dataBase64: toBase64(PNG_BYTES), mediaType: 'image/jpeg' }),
    JSON.stringify({ dataBase64: toBase64(JPEG_BYTES), mediaType: 'image/webp' }),
  ];
  for (const raw of invalidPayloads) {
    assert.throws(() => parseOcrPayload(raw), PluginInputError, raw);
  }

  // Oversized image (> 10 MiB decoded) is rejected.
  const oversized = Buffer.alloc(MAX_OCR_IMAGE_BYTES + 3, 0);
  PNG_BYTES.forEach((b, i) => { oversized[i] = b; });
  assert.throws(
    () => parseOcrPayload({ dataBase64: oversized.toString('base64'), mediaType: 'image/png' }),
    (err) => err instanceof PluginInputError && err.code === 'IMAGE_TOO_LARGE',
  );
});

test('normalizeOcrText collapses CJK spaces for WinRT while keeping English words and line breaks', () => {
  const rawWinRt = [
    '王 总 监 10 : 15',
    '小 张 ， 你 抽 空 把 Q3 的 ERP 报 表 整 理 一 下 ，',
    '明 早 9 : 30 前 发 到 群 里 ！',
    '',
    '',
    '',
    'Please check Hello World 2026 report ( 测 试 ) .',
  ].join('\r\n');

  assert.equal(
    normalizeOcrText(rawWinRt, 'winrt-ocr'),
    [
      '王总监 10:15',
      '小张，你抽空把 Q3 的 ERP 报表整理一下，',
      '明早 9:30 前发到群里！',
      '',
      'Please check Hello World 2026 report (测试).',
    ].join('\n'),
  );

  // Vision output preserves original spaces and strips an accidental single outer fence.
  const rawVision = '```text\n王总监 10:15  \n小张，你抽空把 Q3 报表整理一下。\n```';
  assert.equal(
    normalizeOcrText(rawVision, 'vision'),
    '王总监 10:15\n小张，你抽空把 Q3 报表整理一下。',
  );
});

test('normalizeOcrText keeps Latin spacing around curly quotes, em dashes, ellipses, and middle dots', () => {
  const rawLatin = [
    'The report — and the “best” option — is ready…',
    'A — B',
    'the “best” option',
    'John · Smith said “hello” … wait',
  ].join('\n');
  assert.equal(normalizeOcrText(rawLatin, 'winrt-ocr'), rawLatin);

  assert.equal(
    normalizeOcrText('你 说 “ 好 ” 吗 ？ 等 等 … 还 有 · 这 个 — 下 次', 'winrt-ocr'),
    '你说“好”吗？等等…还有·这个—下次',
  );
});

test('normalizeOcrText strips a paired fence after an explanatory prefix without dropping the prefix', () => {
  const prefixed = '识别结果如下：\n```text\n王总监 10:15\n小张，你抽空把 Q3 报表整理一下。\n```';
  assert.equal(
    normalizeOcrText(prefixed, 'vision'),
    '识别结果如下：\n王总监 10:15\n小张，你抽空把 Q3 报表整理一下。',
  );

  const prefixedNoLanguage = '前置说明\n```\n第一行\n第二行\n```';
  assert.equal(normalizeOcrText(prefixedNoLanguage, 'vision'), '前置说明\n第一行\n第二行');

  const unpaired = 'plain text\n```\nstill open';
  assert.equal(normalizeOcrText(unpaired, 'vision'), unpaired);
});

test('normalizeOcrText preserves screenshot indentation and alignment while trimming blank edges', () => {
  const raw = [
    '    function  demo() {',
    '      const  value = 1;  ',
    '        return value;',
    '    }  ',
  ].join('\n');
  assert.equal(
    normalizeOcrText(raw, 'winrt-ocr'),
    [
      '    function  demo() {',
      '      const  value = 1;',
      '        return value;',
      '    }',
    ].join('\n'),
  );
  assert.equal(normalizeOcrText('\n\n    indented  line  \n\n', 'winrt-ocr'), '    indented  line');
});

test('resolveVisionModel prefers default model when image-capable, otherwise scans providers for first vision model', async () => {
  // Case 1: default model supports image via resolveModelInfo.
  const defaultVisionCtx = {
    get: (name) => {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-flash' }) };
      }
      if (name === 'llm') return defaultVisionCtx.llm;
      return undefined;
    },
    llm: {
      resolveModelInfo: async (provider, model) => ({
        provider,
        id: model,
        name: 'DeepSeek Flash',
        inputModalities: ['text', 'image'],
      }),
      listProviders: () => { throw new Error('should not scan providers when default model is vision-capable'); },
      listModels: async () => [],
    },
  };
  assert.deepEqual(
    await resolveVisionModel(defaultVisionCtx),
    { provider: 'deepseek', model: 'deepseek-flash' },
  );

  // Case 2: default model is text-only, so it scans providers and picks first image-capable model.
  const scanCtx = {
    get: (name) => {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) };
      }
      if (name === 'llm') return scanCtx.llm;
      return undefined;
    },
    llm: {
      resolveModelInfo: async () => ({
        provider: 'deepseek',
        id: 'deepseek-chat',
        name: 'DeepSeek Chat',
        inputModalities: ['text'],
      }),
      listProviders: () => [{ id: 'broken' }, { id: 'deepseek' }],
      listModels: async (provider) => {
        if (provider === 'broken') throw new Error('offline');
        return [
          { provider: 'deepseek', id: 'deepseek-chat', name: 'Chat', inputModalities: ['text'] },
          { provider: 'deepseek', id: 'deepseek-flash', name: 'Flash', inputModalities: ['text', 'image'] },
        ];
      },
    },
  };
  assert.deepEqual(
    await resolveVisionModel(scanCtx),
    { provider: 'deepseek', model: 'deepseek-flash' },
  );

  // Case 3: default model verified via listModels when resolveModelInfo is absent.
  const listOnlyCtx = {
    get: (name) => {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'p', model: 'vl-1' }) };
      }
      if (name === 'llm') return listOnlyCtx.llm;
      return undefined;
    },
    llm: {
      listModels: async () => [{ provider: 'p', id: 'vl-1', inputModalities: ['text', 'image'] }],
    },
  };
  assert.deepEqual(await resolveVisionModel(listOnlyCtx), { provider: 'p', model: 'vl-1' });
});

test('resolveVisionModel reads the default vision model from a plain direct-service ctx', async () => {
  const plainCtx = {
    agentDefaultModel: {
      currentSelection: () => ({ provider: 'local', model: 'vl-7' }),
    },
    llm: {
      resolveModelInfo: async (provider, model) => ({
        provider,
        id: model,
        inputModalities: ['text', 'image'],
      }),
      listProviders: () => { throw new Error('should not scan after the default vision model is confirmed'); },
    },
  };

  assert.deepEqual(
    await resolveVisionModel(plainCtx),
    { provider: 'local', model: 'vl-7' },
  );
});

test('normalizeModelModalities and hasVisionModalities accept all host modality shapes', () => {
  assert.deepEqual(normalizeModelModalities({ inputModalities: ['text', 'image'] }), { text: true, image: true });
  assert.deepEqual(normalizeModelModalities({ modalities: ['TEXT', 'IMAGE'] }), { text: true, image: true });
  assert.deepEqual(normalizeModelModalities({ inputModality: 'text,image' }), { text: true, image: true });
  assert.deepEqual(normalizeModelModalities({ modality: 'image' }), { text: false, image: true });
  assert.deepEqual(normalizeModelModalities({ capabilities: { text: true, image: true } }), { text: true, image: true });
  assert.deepEqual(normalizeModelModalities({ capabilities: { text: true } }), { text: true, image: undefined });
  assert.equal(normalizeModelModalities({}), undefined);
  assert.equal(normalizeModelModalities({ id: 'no-modalities' }), undefined);
  assert.equal(normalizeModelModalities(null), undefined);
  assert.equal(normalizeModelModalities({ inputModalities: [] }), undefined);
  assert.equal(normalizeModelModalities({ modalities: [] }), undefined);
  assert.equal(normalizeModelModalities({ inputModality: '' }), undefined);
  assert.equal(normalizeModelModalities({ modality: '   ' }), undefined);
  assert.deepEqual(
    normalizeModelModalities({ inputModalities: [], capabilities: { text: true, image: true } }),
    { text: true, image: true },
  );

  const visionEntries = [
    { inputModalities: ['text', 'image'] },
    { modalities: ['image', 'text'] },
    { inputModality: 'image,text' },
    { modality: 'text/image' },
    { capabilities: { text: true, image: true } },
  ];
  for (const entry of visionEntries) {
    assert.equal(hasVisionModalities(entry), true, JSON.stringify(entry));
  }
  const nonVisionEntries = [
    undefined,
    null,
    'image',
    {},
    { inputModalities: ['image'] },
    { modalities: ['text'] },
    { capabilities: { text: true, image: false } },
    { inputModalities: ['text', 'image'], capabilities: { text: false } },
    { inputModalities: ['text', 'image'], inputModality: 'text' },
    { inputModality: 'image' },
    { inputModality: 'image', capabilities: { text: true } },
    { inputModalities: [] },
    { inputModality: '' },
  ];
  for (const entry of nonVisionEntries) {
    assert.equal(hasVisionModalities(entry), false, JSON.stringify(entry));
  }
});

test('normalizeModelModalities normalizes modality aliases and ignores unknown tokens', () => {
  // `vision`/`visual` describe chat models that also accept images.
  for (const entry of [
    { modalities: ['vision'] },
    { inputModalities: ['visual'] },
    { modality: 'vision' },
    { inputModalities: ['vision', 'mystery'] },
  ]) {
    assert.deepEqual(normalizeModelModalities(entry), { text: true, image: true }, JSON.stringify(entry));
    assert.equal(hasVisionModalities(entry), true, JSON.stringify(entry));
    assert.equal(isUsableTextModelEntry({ id: 'm', ...entry }), true, JSON.stringify(entry));
  }

  // Multimodal aliases cover both text and image.
  for (const alias of ['multimodal', 'multi-modal', 'multi_modal', 'multi modal', 'omni']) {
    const entry = { modalities: [alias] };
    assert.deepEqual(normalizeModelModalities(entry), { text: true, image: true }, alias);
    assert.equal(hasVisionModalities(entry), true, alias);
  }

  // Text aliases keep text fallback eligible without advertising image input.
  for (const alias of ['text', 'chat', 'completion', 'completions']) {
    const entry = { modalities: [alias] };
    assert.deepEqual(normalizeModelModalities(entry), { text: true, image: false }, alias);
    assert.equal(isUsableTextModelEntry({ id: 'm', ...entry }), true, alias);
    assert.equal(hasVisionModalities(entry), false, alias);
  }

  // Unknown-only token lists are not declarations, so they cannot exclude fallback.
  assert.equal(normalizeModelModalities({ modalities: ['mystery'] }), undefined);
  assert.equal(normalizeModelModalities({ inputModality: 'mystery' }), undefined);
  assert.equal(isUsableTextModelEntry({ id: 'm', modalities: ['mystery'] }), true);
  assert.deepEqual(
    normalizeModelModalities({ capabilities: { text: true }, modalities: ['mystery'] }),
    { text: true, image: undefined },
  );
  assert.deepEqual(
    normalizeModelModalities({ modalities: ['chat', 'mystery'] }),
    { text: true, image: false },
  );

  // Known non-text/non-image modalities still exclude both explicitly, even
  // alongside unknown tokens or another source that declares one of them.
  for (const token of ['audio', 'video', 'pdf', 'embedding', 'embeddings']) {
    const entry = { modalities: [token] };
    assert.deepEqual(normalizeModelModalities(entry), { text: false, image: false }, token);
    assert.equal(isUsableTextModelEntry({ id: 'm', ...entry }), false, token);
    assert.equal(hasVisionModalities(entry), false, token);
  }
  assert.deepEqual(
    normalizeModelModalities({ modalities: ['audio', 'mystery'] }),
    { text: false, image: false },
  );
  assert.deepEqual(
    normalizeModelModalities({ modalities: ['vision'], inputModality: 'audio' }),
    { text: false, image: false },
  );
  assert.deepEqual(
    normalizeModelModalities({ modalities: ['vision'], capabilities: { text: false } }),
    { text: false, image: true },
  );
  assert.equal(
    hasVisionModalities({ modalities: ['vision'], capabilities: { text: false } }),
    false,
  );
});

test('resolveVisionModel accepts capabilities/modalities model entries', async () => {
  const fromInfo = await resolveVisionModelWithPorts({
    defaultSelection: { provider: 'p', model: 'vl' },
    llm: {
      resolveModelInfo: async () => ({ capabilities: { text: true, image: true } }),
    },
  });
  assert.deepEqual(fromInfo, { provider: 'p', model: 'vl' });

  const fromScan = await resolveVisionModelWithPorts({
    llm: {
      listProviders: async () => [{ id: 'p' }],
      listModels: async () => [
        { id: 'text-only', modalities: ['text'] },
        { id: 'vl', modalities: ['text', 'image'] },
      ],
    },
  });
  assert.deepEqual(fromScan, { provider: 'p', model: 'vl' });
});

test('resolveVisionModel caches each provider model list per call and still honors cancellation', async () => {
  const calls = [];
  const cachingPorts = {
    defaultSelection: { provider: 'p', model: 'default-model' },
    llm: {
      resolveModelInfo: async () => ({ id: 'default-model', inputModalities: ['text'] }),
      listProviders: async () => [{ id: 'p' }, { id: 'p' }],
      listModels: async (provider) => {
        calls.push(provider);
        return [
          { provider, id: 'default-model', inputModalities: ['text'] },
          { provider, id: 'vision', inputModalities: ['text', 'image'] },
        ];
      },
    },
  };
  assert.deepEqual(await resolveVisionModelWithPorts(cachingPorts), { provider: 'p', model: 'vision' });
  assert.deepEqual(calls, ['p']);
  assert.deepEqual(await resolveVisionModelWithPorts(cachingPorts), { provider: 'p', model: 'vision' });
  assert.deepEqual(calls, ['p', 'p'], 'the cache is request-local, not global');

  // A rejected listModels result is cached too, so the provider scan does not retry it.
  const failingCalls = [];
  const failingPorts = {
    defaultSelection: { provider: 'p', model: 'm' },
    llm: {
      listProviders: async () => [{ id: 'p' }, { id: 'p' }],
      listModels: async (provider) => {
        failingCalls.push(provider);
        throw new Error('offline');
      },
    },
  };
  assert.equal(await resolveVisionModelWithPorts(failingPorts), undefined);
  assert.deepEqual(failingCalls, ['p']);

  // Abort still wins while the one cached listModels call is pending.
  const controller = new AbortController();
  let pendingCalls = 0;
  const pending = resolveVisionModelWithPorts({
    defaultSelection: { provider: 'slow', model: 'm' },
    llm: {
      listModels: () => {
        pendingCalls += 1;
        return new Promise(() => {});
      },
    },
  }, controller.signal);
  controller.abort();
  assert.equal(await pending, undefined);
  assert.equal(pendingCalls, 1);
});

test('recognizeImage uses DSH vision model with saveImage + exact ImageBlock payload when available', async () => {
  const savedInputs = [];
  const streamCalls = [];
  let winrtCalled = false;
  const imageRef = {
    attachmentId: 'att-123',
    mediaType: 'image/png',
    bytes: PNG_BYTES.byteLength,
    width: 100,
    height: 100,
    name: 'chat.png',
  };
  const ctx = {
    get: (name) => {
      if (name === 'attachments') {
        return {
          saveImage: async (input) => {
            savedInputs.push(input);
            return imageRef;
          },
        };
      }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-flash' }) };
      }
      if (name === 'llm') return ctx.llm;
      return undefined;
    },
    llm: {
      resolveModelInfo: async () => ({
        provider: 'deepseek',
        id: 'deepseek-flash',
        name: 'Flash',
        inputModalities: ['text', 'image'],
      }),
      stream: (options) => {
        streamCalls.push(options);
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: '王总监：明早把报表发我。' };
          yield { type: 'finish', reason: { kind: 'stop' } };
        })();
      },
    },
  };

  const result = await recognizeImage({
    ctx,
    image: makeImage(),
    runWinRt: async () => {
      winrtCalled = true;
      return { ok: true, text: 'should not run', engine: 'winrt-ocr' };
    },
  });

  assert.deepEqual(result, {
    ok: true,
    text: '王总监：明早把报表发我。',
    engine: 'vision',
  });
  assert.equal(winrtCalled, false);
  assert.equal(savedInputs.length, 1);
  assert.ok(savedInputs[0].data instanceof Uint8Array);
  assert.equal(savedInputs[0].mediaType, 'image/png');
  assert.equal(savedInputs[0].name, 'chat.png');

  assert.equal(streamCalls.length, 1);
  assert.equal(streamCalls[0].provider, 'deepseek');
  assert.equal(streamCalls[0].model, 'deepseek-flash');
  assert.equal(streamCalls[0].system, OCR_SYSTEM_PROMPT);
  assert.deepEqual(streamCalls[0].messages, [{
    role: 'user',
    content: [
      { type: 'image', attachment: imageRef },
      { type: 'text', text: OCR_USER_PROMPT },
    ],
  }]);
});

test('recognizeImage automatically falls back to WinRT OCR on vision unavailability, errors, timeout, or empty text', async () => {
  const visionRef = { attachmentId: 'att-1', mediaType: 'image/png', bytes: 12, width: 10, height: 10 };
  const visionInfo = async () => ({ provider: 'p', id: 'vl', name: 'VL', inputModalities: ['text', 'image'] });
  const makeVisionCtx = (attachments, llm) => ({
    get: (name) => {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'vl' }) };
      if (name === 'attachments') return attachments;
      if (name === 'llm') return llm;
      return undefined;
    },
    llm,
  });

  const scenarios = [
    {
      name: 'missing attachments service',
      ctx: { llm: { stream: () => (async function* () {})() } },
      expectedReason: 'vision-unavailable',
    },
    {
      name: 'no vision model',
      ctx: {
        attachments: { saveImage: async () => visionRef },
        llm: {
          listProviders: () => [{ id: 'p' }],
          listModels: async () => [{ provider: 'p', id: 'text-only', inputModalities: ['text'] }],
          stream: () => (async function* () {})(),
        },
      },
      expectedReason: 'no-vision-model',
    },
    {
      name: 'saveImage throws',
      ctx: makeVisionCtx(
        { saveImage: async () => { throw new Error('disk full'); } },
        { resolveModelInfo: visionInfo, stream: () => (async function* () {})() },
      ),
      expectedReason: 'vision-error',
    },
    {
      name: 'stream finishes with error',
      ctx: makeVisionCtx(
        { saveImage: async () => visionRef },
        {
          resolveModelInfo: visionInfo,
          stream: () => (async function* () {
            yield { type: 'finish', reason: { kind: 'error', failure: { code: 'HTTP_500', message: 'boom' } } };
          })(),
        },
      ),
      expectedReason: 'vision-finish-error',
    },
    {
      name: 'vision returns empty text',
      ctx: makeVisionCtx(
        { saveImage: async () => visionRef },
        {
          resolveModelInfo: visionInfo,
          stream: () => (async function* () {
            yield { type: 'text-delta', index: 0, text: '   \n  ' };
            yield { type: 'finish', reason: { kind: 'stop' } };
          })(),
        },
      ),
      expectedReason: 'vision-empty',
    },
    {
      name: 'vision times out',
      ctx: makeVisionCtx(
        { saveImage: async () => visionRef },
        {
          resolveModelInfo: visionInfo,
          stream: (opts) => (async function* () {
            await new Promise((resolve) => opts.signal.addEventListener('abort', resolve, { once: true }));
            yield { type: 'finish', reason: { kind: 'aborted' } };
          })(),
        },
      ),
      visionTimeoutMs: 25,
      expectedReason: 'vision-timeout',
    },
  ];

  for (const scenario of scenarios) {
    let winrtCalls = 0;
    const outcome = await recognizeImage({
      ctx: scenario.ctx,
      image: makeImage(),
      visionTimeoutMs: scenario.visionTimeoutMs ?? 500,
      runWinRt: async () => {
        winrtCalls += 1;
        return { ok: true, text: '回退识别结果', engine: 'winrt-ocr' };
      },
    });
    assert.equal(winrtCalls, 1, scenario.name);
    assert.deepEqual(outcome, {
      ok: true,
      text: '回退识别结果',
      engine: 'winrt-ocr',
      fallbackReason: scenario.expectedReason,
    }, scenario.name);
  }
});

test('external AbortSignal aborts immediately and NEVER falls back to WinRT OCR', async () => {
  // Pre-aborted signal.
  const preAborted = new AbortController();
  preAborted.abort();
  let winrtRan = false;
  await assert.rejects(
    () => recognizeImage({
      ctx: {},
      image: makeImage(),
      signal: preAborted.signal,
      runWinRt: async () => {
        winrtRan = true;
        return { ok: true, text: 'nope', engine: 'winrt-ocr' };
      },
    }),
    OcrAbortedError,
  );
  assert.equal(winrtRan, false);

  // Aborted mid-vision-stream.
  const liveAbort = new AbortController();
  let streamStarted;
  const startedPromise = new Promise((resolve) => { streamStarted = resolve; });
  const ctx = {
    get: (name) => {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'vl' }) };
      if (name === 'attachments') return { saveImage: async () => ({ attachmentId: 'att-1' }) };
      if (name === 'llm') return ctx.llm;
      return undefined;
    },
    llm: {
      resolveModelInfo: async () => ({ provider: 'p', id: 'vl', name: 'VL', inputModalities: ['text', 'image'] }),
      stream: (opts) => (async function* () {
        streamStarted();
        await new Promise((resolve) => opts.signal.addEventListener('abort', resolve, { once: true }));
        throw new Error('stream aborted');
      })(),
    },
  };

  const pending = recognizeImage({
    ctx,
    image: makeImage(),
    signal: liveAbort.signal,
    runWinRt: async () => {
      winrtRan = true;
      return { ok: true, text: 'must not fallback', engine: 'winrt-ocr' };
    },
  });
  await startedPromise;
  liveAbort.abort();

  await assert.rejects(() => pending, OcrAbortedError);
  assert.equal(winrtRan, false, 'external cancel must never trigger WinRT fallback');
});

test('recognizeWithWinRt passes path safely via env, normalizes output, cleans up temp file, and handles errors safely', async () => {
  // Non-win32 platform returns classified failure without spawning.
  let spawnedOnLinux = false;
  const linuxRes = await recognizeWithWinRt({
    image: makeImage(),
    platform: 'linux',
    spawnImpl: () => { spawnedOnLinux = true; },
  });
  assert.equal(spawnedOnLinux, false);
  assert.equal(linuxRes.ok, false);
  assert.match(linuxRes.error, /Windows/u);
  assert.doesNotMatch(linuxRes.error, /暂无可用视觉模型/u);
  assert.match(linuxRes.error, /检查 DSH 的视觉模型配置/u);

  // Success on win32: path in env, not interpolated in args, temp file deleted afterward.
  let capturedPath;
  let capturedArgs;
  let capturedCommand;
  const okRes = await recognizeWithWinRt({
    image: makeImage(),
    platform: 'win32',
    spawnImpl: createMockSpawn({
      stdout: '王 哥 ， 你 抽 空 把 报 表 整 理 一 下 。\n明 早 发 我',
      onSpawn: ({ command, args, options }) => {
        capturedCommand = command;
        capturedArgs = args;
        capturedPath = options.env.YPM_OCR_IMAGE_PATH;
        assert.equal(existsSync(capturedPath), true, 'temp image file must exist when powershell starts');
        assert.equal(args.join(' ').includes(capturedPath), false, 'temp path must never be interpolated into args');
      },
    }),
  });
  assert.match(capturedCommand, /WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/iu);
  assert.equal(capturedArgs.includes('-NoProfile'), true);
  assert.equal(capturedArgs.includes('-NonInteractive'), true);
  assert.equal(capturedArgs.includes('-STA'), true);
  const capturedScript = capturedArgs.join('\n');
  assert.match(capturedScript, /MaxImageDimension/u);
  assert.match(capturedScript, /OCR_IMAGE_TOO_LARGE/u);
  assert.match(capturedScript, /\[Console\]::OpenStandardOutput\(\)/u);
  assert.match(capturedScript, /UTF8Encoding/u);
  assert.doesNotMatch(capturedScript, /\[Console\]::OutputEncoding/u);
  assert.doesNotMatch(capturedScript, /\[Console\]::Out\.Write/u);
  assert.equal(existsSync(capturedPath), false, 'temp image file must be deleted after completion');
  assert.deepEqual(okRes, {
    ok: true,
    text: '王哥，你抽空把报表整理一下。\n明早发我',
    engine: 'winrt-ocr',
  });

  // Decode error on WebP returns WebP-specific guidance without leaking paths or stack trace.
  let failedTempPath;
  const webpFail = await recognizeWithWinRt({
    image: makeImage(WEBP_BYTES, 'image/webp', 'a.webp'),
    platform: 'win32',
    spawnImpl: createMockSpawn({
      exitCode: 4,
      stderr: 'OCR_DECODE_FAILED C:\\Users\\secret\\path\\stack',
      onSpawn: ({ options }) => { failedTempPath = options.env.YPM_OCR_IMAGE_PATH; },
    }),
  });
  assert.equal(existsSync(failedTempPath), false, 'temp file must be cleaned up on failure');
  assert.equal(webpFail.ok, false);
  assert.match(webpFail.error, /WebP/u);
  assert.equal(webpFail.error.includes('secret'), false);

  // Offline WinRT caps image dimensions at OcrEngine.MaxImageDimension (2600).
  let tooLargeTempPath;
  const tooLargeFail = await recognizeWithWinRt({
    image: makeImage(),
    platform: 'win32',
    spawnImpl: createMockSpawn({
      exitCode: 5,
      stderr: 'OCR_IMAGE_TOO_LARGE C:\\Users\\secret\\path\\stack',
      onSpawn: ({ options }) => { tooLargeTempPath = options.env.YPM_OCR_IMAGE_PATH; },
    }),
  });
  assert.equal(existsSync(tooLargeTempPath), false, 'temp file must be cleaned up after oversized-image failure');
  assert.equal(tooLargeFail.ok, false);
  assert.match(tooLargeFail.error, /尺寸上限/u);
  assert.match(tooLargeFail.error, /裁剪|缩小/u);
  assert.equal(tooLargeFail.error.includes('secret'), false);

  // Missing language pack returns safe error.
  const noEngine = await recognizeWithWinRt({
    image: makeImage(),
    platform: 'win32',
    spawnImpl: createMockSpawn({ exitCode: 2, stderr: 'OCR_NO_ENGINE' }),
  });
  assert.equal(noEngine.ok, false);
  assert.match(noEngine.error, /语言包/u);

  // Empty recognized output returns 422 empty-text error.
  const emptyOut = await recognizeWithWinRt({
    image: makeImage(),
    platform: 'win32',
    spawnImpl: createMockSpawn({ stdout: '   \n  ', exitCode: 0 }),
  });
  assert.equal(emptyOut.ok, false);
  assert.equal(emptyOut.statusCode, 422);
  assert.match(emptyOut.error, /未在图片中识别到可用文字/u);

  // Timeout kills process and cleans up temp file.
  let timedOutChild;
  let timedOutPath;
  const timeoutRes = await recognizeWithWinRt({
    image: makeImage(),
    platform: 'win32',
    timeoutMs: 30,
    spawnImpl: createMockSpawn({
      delayMs: 5000,
      onSpawn: ({ child, options }) => {
        timedOutChild = child;
        timedOutPath = options.env.YPM_OCR_IMAGE_PATH;
      },
    }),
  });
  assert.equal(timedOutChild.killed, true);
  assert.equal(existsSync(timedOutPath), false);
  assert.equal(timeoutRes.ok, false);
  assert.match(timeoutRes.error, /超时/u);

  // Abort kills process, throws OcrAbortedError, and cleans up temp file.
  const abortCtrl = new AbortController();
  let abortedChild;
  let abortedPath;
  const abortPending = recognizeWithWinRt({
    image: makeImage(),
    platform: 'win32',
    signal: abortCtrl.signal,
    spawnImpl: createMockSpawn({
      delayMs: 5000,
      onSpawn: ({ child, options }) => {
        abortedChild = child;
        abortedPath = options.env.YPM_OCR_IMAGE_PATH;
        queueMicrotask(() => abortCtrl.abort());
      },
    }),
  });
  await assert.rejects(() => abortPending, OcrAbortedError);
  assert.equal(abortedChild.killed, true);
  assert.equal(existsSync(abortedPath), false);
});

test('recognizeImage returns safe Chinese error when both vision and WinRT fail', async () => {
  const result = await recognizeImage({
    ctx: {
      attachments: { saveImage: async () => { throw new Error('SECRET_PROVIDER_URL https://internal'); } },
      llm: {
        listProviders: () => [{ id: 'p' }],
        listModels: async () => [{ provider: 'p', id: 'vl', inputModalities: ['text', 'image'] }],
        stream: () => (async function* () {})(),
      },
    },
    image: makeImage(),
    platform: 'win32',
    spawnImpl: createMockSpawn({ exitCode: 1, stderr: 'C:\\secret\\internal\\trace' }),
  });
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
  assert.ok(result.error.length > 0);
  assert.equal(result.error.includes('SECRET_PROVIDER_URL'), false);
  assert.equal(result.error.includes('C:\\secret'), false);
});

test('recognizeWithVision returns vision-unavailable when ctx lacks stream or attachments', async () => {
  assert.deepEqual(
    await recognizeWithVision({ ctx: {}, image: makeImage() }),
    { ok: false, reason: 'vision-unavailable' },
  );
});

test('Cordis proxy throwing on uninjected ctx.attachments safely falls back to WinRT OCR', async () => {
  let directPropertyReads = 0;
  const cordisCtx = new Proxy(
    {
      get(name) {
        if (name === 'attachments') return undefined;
        return undefined;
      },
      llm: {
        stream: () => (async function* () {})(),
      },
    },
    {
      get(target, prop, receiver) {
        if (prop === 'attachments') {
          directPropertyReads += 1;
          throw new Error('cannot get property "attachments" without inject');
        }
        return Reflect.get(target, prop, receiver);
      },
    },
  );

  let winrtCalls = 0;
  const result = await recognizeImage({
    ctx: cordisCtx,
    image: makeImage(),
    runWinRt: async () => {
      winrtCalls += 1;
      return { ok: true, text: 'Cordis 安全回退结果', engine: 'winrt-ocr' };
    },
  });
  assert.equal(directPropertyReads, 0, 'must not read ctx.attachments directly when ctx.get is available');
  assert.equal(winrtCalls, 1);
  assert.deepEqual(result, {
    ok: true,
    text: 'Cordis 安全回退结果',
    engine: 'winrt-ocr',
    fallbackReason: 'vision-unavailable',
  });
});

test('recognizeWithWinRt destroys pipes and retries temp file cleanup on delayed close after kill()', async () => {
  const abortCtrl = new AbortController();
  let spawnedChild;
  let capturedPath;
  let unlinkAttempts = 0;

  const customSpawn = (_command, _args, options) => {
    const child = new EventEmitter();
    child.stdout = Object.assign(new EventEmitter(), {
      destroyed: false,
      destroy() { this.destroyed = true; },
    });
    child.stderr = Object.assign(new EventEmitter(), {
      destroyed: false,
      destroy() { this.destroyed = true; },
    });
    child.killed = false;
    child.kill = () => { child.killed = true; };
    spawnedChild = child;
    capturedPath = options.env.YPM_OCR_IMAGE_PATH;
    queueMicrotask(() => abortCtrl.abort());
    return child;
  };

  // Simulate Windows holding the file lock until powershell.exe actually closes:
  // first unlink (from finally) throws EBUSY, second unlink (from child close) deletes it.
  let resolveSecondUnlink;
  const secondUnlinkDone = new Promise((resolve) => { resolveSecondUnlink = resolve; });
  const customUnlink = async (path) => {
    unlinkAttempts += 1;
    if (unlinkAttempts === 1) {
      const err = new Error('EBUSY: resource busy or locked');
      err.code = 'EBUSY';
      throw err;
    }
    try {
      await unlink(path);
    } finally {
      resolveSecondUnlink();
    }
  };

  await assert.rejects(
    () => recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      signal: abortCtrl.signal,
      spawnImpl: customSpawn,
      unlinkImpl: customUnlink,
    }),
    OcrAbortedError,
  );

  assert.equal(spawnedChild.killed, true);
  assert.equal(spawnedChild.stdout.destroyed, true);
  assert.equal(spawnedChild.stderr.destroyed, true);
  assert.equal(unlinkAttempts, 1);
  assert.equal(existsSync(capturedPath), true, 'file still locked until child exits');

  // Now simulate powershell.exe exiting and releasing the handle.
  spawnedChild.emit('close', null);
  await secondUnlinkDone;
  assert.equal(unlinkAttempts, 2, 'delayed close listener must retry temp file removal');
  assert.equal(existsSync(capturedPath), false, 'temp file must be deleted after delayed close');
});

test('parseOcrPayload applies the HTTP byte limit and rejects oversized base64 before scanning it', () => {
  const wideRaw = '你'.repeat(Math.ceil(MAX_OCR_HTTP_BODY_BYTES / 3) + 1);
  assert.ok(wideRaw.length < MAX_OCR_HTTP_BODY_BYTES, 'UTF-16 length alone would miss this payload');
  assert.throws(
    () => parseOcrPayload(wideRaw),
    (error) => error instanceof PluginInputError && error.code === 'BODY_TOO_LARGE',
  );

  const oversizedBase64 = 'A'.repeat(Math.ceil(MAX_OCR_IMAGE_BYTES / 3) * 4 + 4);
  assert.throws(
    () => parseOcrPayload({ dataBase64: oversizedBase64, mediaType: 'image/png' }),
    (error) => error instanceof PluginInputError && error.code === 'IMAGE_TOO_LARGE',
  );
});

test('parseOcrPayload sanitizes Windows-invalid filename characters and reserved trailing dots', () => {
  const payload = (name) => ({
    dataBase64: toBase64(PNG_BYTES),
    mediaType: 'image/png',
    name,
  });
  assert.equal(parseOcrPayload(payload('a<b>c:d"e|f?g*h.png')).name, 'abcdefgh.png');
  assert.equal(parseOcrPayload(payload('  report. . .  ')).name, 'report');
  assert.equal(parseOcrPayload(payload('CON.txt')).name, undefined);
  assert.equal(parseOcrPayload(payload('a..png')).name, 'a..png');
  const longName = `${'😀'.repeat(119)}.png`;
  assert.equal(parseOcrPayload(payload(longName)).name, '😀'.repeat(119));
  assert.equal(parseOcrPayload(payload(`${'😀'.repeat(120)}.png`)).name, '😀'.repeat(120));
  assert.equal(parseOcrPayload(payload(`${'a'.repeat(1_000_000)}.png`)).name, 'a'.repeat(120));
});

test('recognizeImage reports the actual vision reason when WinRT is unsupported on this platform', async () => {
  const visionRef = { attachmentId: 'att-1', mediaType: 'image/png', bytes: 12, width: 10, height: 10 };
  const visionInfo = async () => ({
    provider: 'p', id: 'vl', name: 'VL', inputModalities: ['text', 'image'],
  });
  const ctxFor = (stream) => ({
    get(name) {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'p', model: 'vl' }) };
      }
      if (name === 'attachments') return { saveImage: async () => visionRef };
      if (name === 'llm') return { resolveModelInfo: visionInfo, stream };
      return undefined;
    },
  });
  const unsupportedWinRt = async () => ({
    ok: false,
    reason: 'unsupported-platform',
    statusCode: 501,
    error: '当前系统不支持 Windows 离线 OCR。',
  });

  const empty = await recognizeImage({
    ctx: ctxFor(() => (async function* () {
      yield { type: 'text-delta', index: 0, text: '   \n ' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })()),
    image: makeImage(),
    runWinRt: unsupportedWinRt,
  });
  assert.equal(empty.statusCode, 422);
  assert.match(empty.error, /未在图片中识别到可用文字/u);

  const timedOut = await recognizeImage({
    ctx: ctxFor((options) => (async function* () {
      await new Promise((resolve) => options.signal.addEventListener('abort', resolve, { once: true }));
      yield { type: 'finish', reason: { kind: 'aborted' } };
    })()),
    image: makeImage(),
    visionTimeoutMs: 20,
    runWinRt: unsupportedWinRt,
  });
  assert.equal(timedOut.statusCode, 502);
  assert.match(timedOut.error, /超时/u);

  const unavailable = await recognizeImage({
    ctx: {},
    image: makeImage(),
    runWinRt: unsupportedWinRt,
  });
  assert.equal(unavailable.statusCode, 502);
  assert.match(unavailable.error, /配置支持图片的视觉模型/u);
});

test('vision timeout covers slow model discovery and saves image through the shared abort signal', async () => {
  let listedProviders = 0;
  const discoveryCtx = {
    get(name) {
      if (name === 'attachments') return { saveImage: async () => ({ attachmentId: 'should-not-save' }) };
      if (name === 'llm') {
        return {
          listProviders: () => {
            listedProviders += 1;
            return new Promise(() => {});
          },
          listModels: () => new Promise(() => {}),
          stream: () => (async function* () {})(),
        };
      }
      return undefined;
    },
  };
  const discovery = await recognizeWithVision({
    ctx: discoveryCtx,
    image: makeImage(),
    timeoutMs: 25,
  });
  assert.deepEqual(discovery, { ok: false, reason: 'vision-timeout' });
  assert.equal(listedProviders, 1);

  let saveSignal;
  const ctx = {
    get(name) {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'p', model: 'vl' }) };
      }
      if (name === 'attachments') {
        return {
          saveImage: (input) => {
            saveSignal = input.signal;
            return new Promise(() => {});
          },
        };
      }
      if (name === 'llm') {
        return {
          resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }),
          stream: () => (async function* () {})(),
        };
      }
      return undefined;
    },
  };
  const save = await recognizeWithVision({ ctx, image: makeImage(), timeoutMs: 25 });
  assert.deepEqual(save, { ok: false, reason: 'vision-timeout' });
  assert.ok(saveSignal);
  assert.equal(saveSignal.aborted, true);
});

test('vision OCR treats non-finite and overflowing timeouts as a long wait, not an immediate abort', async () => {
  for (const timeoutMs of [Infinity, NaN, 2_147_483_648]) {
    const ctx = {
      get(name) {
        if (name === 'agentDefaultModel') {
          return { currentSelection: () => ({ provider: 'p', model: 'vl' }) };
        }
        if (name === 'attachments') {
          return {
            saveImage: async () => ({
              attachmentId: 'att-timeout', mediaType: 'image/png', bytes: 8, width: 1, height: 1,
            }),
          };
        }
        if (name === 'llm') {
          return {
            resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }),
            stream: () => (async function* () {
              await new Promise((resolve) => setTimeout(resolve, 15));
              yield { type: 'text-delta', index: 0, text: '超时边界' };
              yield { type: 'finish', reason: { kind: 'stop' } };
            })(),
          };
        }
        return undefined;
      },
    };

    assert.deepEqual(
      await recognizeWithVision({ ctx, image: makeImage(), timeoutMs }),
      { ok: true, text: '超时边界', engine: 'vision' },
      String(timeoutMs),
    );
  }
});

test('WinRT OCR treats non-finite and overflowing timeouts as a long wait, not an immediate abort', async () => {
  for (const timeoutMs of [Infinity, NaN, 2_147_483_648]) {
    assert.deepEqual(
      await recognizeWithWinRt({
        image: makeImage(),
        timeoutMs,
        platform: 'win32',
        spawnImpl: createMockSpawn({ stdout: '离线超时边界', delayMs: 15 }),
      }),
      { ok: true, text: '离线超时边界', engine: 'winrt-ocr' },
      String(timeoutMs),
    );
  }
});

test('WinRT child receives only allowlisted Windows environment plus its dedicated image path', async () => {
  const previous = process.env.YPM_OCR_TEST_SECRET;
  process.env.YPM_OCR_TEST_SECRET = 'must-not-leak';
  let capturedEnv;
  try {
    const result = await recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      spawnImpl: createMockSpawn({
        stdout: '识别结果',
        onSpawn: ({ options }) => { capturedEnv = options.env; },
      }),
    });
    assert.equal(result.ok, true);
  } finally {
    if (previous === undefined) delete process.env.YPM_OCR_TEST_SECRET;
    else process.env.YPM_OCR_TEST_SECRET = previous;
  }

  assert.equal(capturedEnv.YPM_OCR_TEST_SECRET, undefined);
  assert.equal(typeof capturedEnv.YPM_OCR_IMAGE_PATH, 'string');
  const allowed = new Set([
    'systemroot', 'windir', 'systemdrive', 'comspec', 'pathext', 'path', 'psmodulepath',
    'temp', 'tmp', 'userprofile', 'homedrive', 'homepath', 'ypm_ocr_image_path',
  ]);
  for (const key of Object.keys(capturedEnv)) {
    assert.ok(allowed.has(key.toLowerCase()), `unexpected inherited environment: ${key}`);
  }
});

test('WinRT PowerShell root falls back from an empty SystemRoot, trims the root, and refuses a blank root', async () => {
  const saved = {
    SystemRoot: process.env.SystemRoot,
    windir: process.env.windir,
  };
  const restore = () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  const setRoots = (systemRoot, windir) => {
    if (systemRoot === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = systemRoot;
    if (windir === undefined) delete process.env.windir;
    else process.env.windir = windir;
  };
  const expectedExecutable = (root) =>
    join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const runWithRoot = async (systemRoot, windir, onCommand) => {
    setRoots(systemRoot, windir);
    return recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      spawnImpl: createMockSpawn({
        stdout: '根目录识别结果',
        onSpawn: onCommand,
      }),
    });
  };

  try {
    // Empty SystemRoot is falsy and must fall back to windir.
    let fallbackCommand;
    const fallback = await runWithRoot('', 'C:\\FallbackWindows', ({ command }) => {
      fallbackCommand = command;
    });
    assert.equal(fallback.ok, true);
    assert.equal(fallbackCommand, expectedExecutable('C:\\FallbackWindows'));

    // Missing SystemRoot also falls back to windir (including padded values).
    let missingCommand;
    const missing = await runWithRoot(undefined, '  D:\\PaddedWindir  ', ({ command }) => {
      missingCommand = command;
    });
    assert.equal(missing.ok, true);
    assert.equal(missingCommand, expectedExecutable('D:\\PaddedWindir'));

    // A padded SystemRoot is trimmed before validation and path construction.
    let trimmedCommand;
    const trimmed = await runWithRoot('  C:\\TrimmedWindows  ', 'E:\\IgnoredWindows', ({ command }) => {
      trimmedCommand = command;
    });
    assert.equal(trimmed.ok, true);
    assert.equal(trimmedCommand, expectedExecutable('C:\\TrimmedWindows'));

    // Blank or missing roots must not spawn a child with a broken executable path.
    for (const [systemRoot, windir] of [
      ['', ''],
      ['   ', ''],
      ['', '   '],
      [undefined, undefined],
      [undefined, '   '],
    ]) {
      let spawned = false;
      const result = await runWithRoot(systemRoot, windir, () => {
        spawned = true;
      });
      const label = `${String(systemRoot)}/${String(windir)}`;
      assert.equal(spawned, false, `must not spawn for blank root ${label}`);
      assert.equal(result.ok, false, label);
      assert.equal(result.reason, 'winrt-failed', label);
      assert.equal(result.statusCode, 502, label);
      assert.equal(result.error, '本机离线 OCR 识别失败，请重试或手动输入原话。', label);
    }
  } finally {
    restore();
  }
});

test('WinRT writeFile failures still run the cleanup path without spawning', async () => {
  const missing = join(tmpdir(), `dsh-ypm-ocr-no-such-dir-${process.pid}-${Date.now()}`);
  let cleanupCalls = 0;
  let spawnCalled = false;
  await assert.rejects(
    () => recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      tmpDir: missing,
      unlinkImpl: async (filePath) => {
        cleanupCalls += 1;
        assert.ok(filePath.startsWith(missing));
        const error = new Error('ENOENT');
        error.code = 'ENOENT';
        throw error;
      },
      spawnImpl: () => {
        spawnCalled = true;
        throw new Error('must not spawn after write failure');
      },
    }),
    (error) => error && error.code === 'ENOENT',
  );
  assert.equal(spawnCalled, false);
  assert.equal(cleanupCalls, 1);
});

test('WinRT cleanup keeps retrying in the background after a close-time unlink failure', async () => {
  const controller = new AbortController();
  let attempts = 0;
  let capturedPath;
  const unlinkImpl = async (filePath) => {
    attempts += 1;
    if (attempts < 3) {
      const error = new Error('EBUSY: resource busy or locked');
      error.code = 'EBUSY';
      throw error;
    }
    await unlink(filePath);
  };
  const pending = recognizeWithWinRt({
    image: makeImage(),
    platform: 'win32',
    signal: controller.signal,
    spawnImpl: createMockSpawn({
      delayMs: 5000,
      onSpawn: ({ options }) => {
        capturedPath = options.env.YPM_OCR_IMAGE_PATH;
        queueMicrotask(() => controller.abort());
      },
    }),
    unlinkImpl,
  });
  await assert.rejects(() => pending, OcrAbortedError);

  for (let i = 0; i < 60 && !(attempts >= 3 && !existsSync(capturedPath)); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(attempts >= 3, 'background cleanup should retry a transiently locked file');
  assert.equal(existsSync(capturedPath), false);
});

test('WinRT cleanup warns once without leaking its path after retries are exhausted', async () => {
  const controller = new AbortController();
  const warnings = [];
  const attempts = [];
  let capturedPath;
  const unlinkImpl = async (filePath) => {
    attempts.push(filePath);
    const error = new Error('EBUSY: resource busy or locked');
    error.code = 'EBUSY';
    throw error;
  };
  try {
    const pending = recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      signal: controller.signal,
      spawnImpl: createMockSpawn({
        delayMs: 5000,
        onSpawn: ({ options }) => {
          capturedPath = options.env.YPM_OCR_IMAGE_PATH;
          queueMicrotask(() => controller.abort());
        },
      }),
      unlinkImpl,
      logger: { warn: (...args) => warnings.push(args.join(' ')) },
    });
    await assert.rejects(() => pending, OcrAbortedError);
    assert.equal(existsSync(capturedPath), true, 'simulated lock leaves the temp file behind');

    for (let i = 0; i < 100 && warnings.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(attempts.length, 4, 'one cleanup attempt plus three retries');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /OCR 临时截图清理失败/u);
    assert.match(warnings[0], /dsh-ypm-ocr-\*/u);
    assert.equal(warnings[0].includes(tmpdir()), false);
    assert.equal(warnings[0].includes(capturedPath), false);

    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(warnings.length, 1, 'the residue warning is emitted only once');
  } finally {
    if (capturedPath) await unlink(capturedPath).catch(() => {});
  }
});

function makeVisionPorts(stream) {
  return {
    defaultSelection: { provider: 'p', model: 'vl' },
    attachments: {
      saveImage: async () => ({
        attachmentId: 'att-ocr-core',
        mediaType: 'image/png',
        bytes: PNG_BYTES.byteLength,
        width: 10,
        height: 10,
      }),
    },
    llm: {
      resolveModelInfo: async () => ({ provider: 'p', id: 'vl', inputModalities: ['text', 'image'] }),
      stream,
    },
  };
}

function delayedTextStream(delayMs, text) {
  return () => (async function* () {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    yield { type: 'text-delta', index: 0, text };
    yield { type: 'finish', reason: { kind: 'stop' } };
  })();
}

test('OCR timeout normalization treats missing, blank, and non-numeric timeout values as a long wait', async () => {
  const longWaitTimeouts = [null, '', '   ', false, true, [], {}, 'abc', '2147483648'];
  for (const timeoutMs of longWaitTimeouts) {
    const vision = await recognizeWithVisionWithPorts({
      ports: makeVisionPorts(delayedTextStream(10, '超时边界')),
      image: makeImage(),
      timeoutMs,
    });
    assert.deepEqual(
      vision,
      { ok: true, text: '超时边界', engine: 'vision' },
      `vision ${String(timeoutMs)}`,
    );

    const winrt = await recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      timeoutMs,
      spawnImpl: createMockSpawn({ stdout: '离线超时边界', delayMs: 10 }),
    });
    assert.deepEqual(
      winrt,
      { ok: true, text: '离线超时边界', engine: 'winrt-ocr' },
      `winrt ${String(timeoutMs)}`,
    );
  }
});

test('OCR timeout normalization keeps explicit non-positive timeouts immediate and parses numeric strings', async () => {
  const timeoutCases = [0, -1, -0, -Infinity, '0', ' -5 ', 25, ' 25 '];
  for (const timeoutMs of timeoutCases) {
    const vision = await recognizeWithVisionWithPorts({
      ports: makeVisionPorts(delayedTextStream(80, '不应完成')),
      image: makeImage(),
      timeoutMs,
    });
    assert.deepEqual(
      vision,
      { ok: false, reason: 'vision-timeout' },
      `vision ${String(timeoutMs)}`,
    );

    const winrt = await recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      timeoutMs,
      spawnImpl: createMockSpawn({ stdout: '不应完成', delayMs: 80 }),
    });
    assert.equal(winrt.ok, false, `winrt ${String(timeoutMs)}`);
    assert.equal(winrt.reason, 'winrt-timeout', `winrt ${String(timeoutMs)}`);
  }
});

test('shared OCR timeout helper is exported from core and maps values without changing semantics', () => {
  assert.equal(MAX_TIMER_DELAY_MS, 2_147_483_647);

  for (const timeoutMs of [
    undefined, null, '', '   ', false, true, [], {}, 'abc',
    NaN, Infinity,
  ]) {
    assert.equal(
      boundedOcrTimeoutMs(timeoutMs),
      MAX_TIMER_DELAY_MS,
      `long wait for ${String(timeoutMs)}`,
    );
  }
  assert.equal(boundedOcrTimeoutMs('Infinity'), MAX_TIMER_DELAY_MS);
  assert.equal(boundedOcrTimeoutMs(2_147_483_648), MAX_TIMER_DELAY_MS);
  assert.equal(boundedOcrTimeoutMs('2147483648'), MAX_TIMER_DELAY_MS);
  assert.equal(boundedOcrTimeoutMs(MAX_TIMER_DELAY_MS), MAX_TIMER_DELAY_MS);

  for (const timeoutMs of [0, -0, -1, -Infinity, '0', ' -5 ', '-Infinity']) {
    assert.equal(boundedOcrTimeoutMs(timeoutMs), 0, `immediate for ${String(timeoutMs)}`);
  }

  assert.equal(boundedOcrTimeoutMs(25), 25);
  assert.equal(boundedOcrTimeoutMs(' 25 '), 25);
  assert.equal(boundedOcrTimeoutMs(1.5), 1.5);
});

test('resolveVisionModel warns once per provider when the default probe and provider scan share a failing model list', async () => {
  const warnings = [];
  const ports = {
    defaultSelection: { provider: 'p', model: 'm' },
    logger: { warn: (...args) => warnings.push(args) },
    llm: {
      listProviders: async () => [{ id: 'p' }, { id: ' p ' }, { id: 'q' }],
      listModels: async (providerId) => {
        throw new Error(`offline:${providerId}`);
      },
    },
  };

  assert.equal(await resolveVisionModelWithPorts(ports), undefined);
  const messages = warnings.map(([message]) => message);
  assert.equal(messages.filter((message) => message.includes('查询提供商 p 模型列表失败')).length, 1);
  assert.equal(messages.filter((message) => message.includes('查询提供商 q 模型列表失败')).length, 1);
  assert.equal(messages.length, 2, 'each distinct provider still warns exactly once');
});

test('resolveVisionModel warns once per distinct provider in a scan and keeps the warned set request-local', async () => {
  const warnings = [];
  const ports = {
    logger: { warn: (message) => warnings.push(message) },
    llm: {
      listProviders: async () => [{ id: 'alpha' }, { id: 'alpha' }, { id: 'beta' }],
      listModels: async (providerId) => {
        throw new Error(`offline:${providerId}`);
      },
    },
  };

  assert.equal(await resolveVisionModelWithPorts(ports), undefined);
  assert.equal(warnings.filter((message) => message.includes('查询提供商 alpha 模型列表失败')).length, 1);
  assert.equal(warnings.filter((message) => message.includes('查询提供商 beta 模型列表失败')).length, 1);
  assert.equal(warnings.length, 2);

  warnings.length = 0;
  assert.equal(await resolveVisionModelWithPorts(ports), undefined);
  assert.equal(warnings.length, 2, 'a new resolution flow warns again for the same providers');
});

test('normalizeOcrText keeps Markdown fences that are transcribed content instead of an accidental outer wrapper', () => {
  const introducedCode = '看这段：\n```js\nconst answer = 42;\n```';
  assert.equal(normalizeOcrText(introducedCode, 'vision'), introducedCode);

  const wholeCodeBlock = '```js\nconst answer = 42;\nconsole.log(answer);\n```';
  assert.equal(normalizeOcrText(wholeCodeBlock, 'vision'), wholeCodeBlock);

  const untaggedCode = '```\nfunction demo() {\n  return 1;\n}\n```';
  assert.equal(normalizeOcrText(untaggedCode, 'vision'), untaggedCode);

  const plainTaggedCode = '```text\nfunction demo() {\n  return 1;\n}\n```';
  assert.equal(normalizeOcrText(plainTaggedCode, 'vision'), plainTaggedCode, 'code inside the fence is content');

  const introducedPlain = '看这段：\n```text\nhello\n```';
  assert.equal(normalizeOcrText(introducedPlain, 'vision'), introducedPlain, 'a content-introducing line is not an OCR wrapper prefix');
});

test('normalizeOcrText does not treat ordinary English as SQL code when deciding whether to strip a fence', () => {
  for (const line of ['Create a group...', 'Update: ...', 'Delete this message']) {
    const wrapped = `\`\`\`text\n${line}\n\`\`\``;
    assert.equal(normalizeOcrText(wrapped, 'vision'), line, line);
  }

  const sql = [
    '```text',
    'SELECT * FROM users;',
    'UPDATE users SET active = 1 WHERE id = 2;',
    '```',
  ].join('\n');
  assert.equal(normalizeOcrText(sql, 'vision'), sql, 'uppercase SQL statements remain code content');
});

test('scanProviderModels returns aborted before calling any provider method when already cancelled', async () => {
  const controller = new AbortController();
  controller.abort();
  const calls = [];
  const result = await scanProviderModels({
    listProviders: async () => {
      calls.push('listProviders');
      return [{ id: 'p' }];
    },
    listModels: async (providerId) => {
      calls.push(`listModels:${providerId}`);
      return [];
    },
    accept: () => true,
    signal: controller.signal,
  });
  assert.deepEqual(result, { status: 'aborted' });
  assert.deepEqual(calls, []);
});

test('scanProviderModels stops scanning provider methods after cancellation mid-scan', async () => {
  const controller = new AbortController();
  const calls = [];
  const result = await scanProviderModels({
    listProviders: async () => {
      calls.push('listProviders');
      return [{ id: 'first' }, { id: 'second' }];
    },
    listModels: async (providerId) => {
      calls.push(`listModels:${providerId}`);
      controller.abort();
      return [{ id: 'text-only', inputModalities: ['text'] }];
    },
    accept: () => false,
    signal: controller.signal,
  });
  assert.deepEqual(result, { status: 'aborted' });
  assert.deepEqual(calls, ['listProviders', 'listModels:first']);
});

test('createModelScanner shares text-model filtering and warns once per failing provider', async () => {
  const warnings = [];
  const scanner = createModelScanner({
    llm: {
      async listProviders() {
        return [{ id: 'alpha' }, { id: 'alpha' }, { id: 'beta' }];
      },
      async listModels(providerId) {
        if (providerId === 'alpha') throw new Error('alpha offline');
        return [
          { id: 'image-only', inputModalities: ['image'] },
          { id: 'text-model', inputModalities: ['text'] },
        ];
      },
    },
    logger: { warn: (...args) => warnings.push(args) },
  });

  const result = await scanner.scan();
  assert.deepEqual(result, {
    status: 'found',
    model: { provider: 'beta', model: 'text-model' },
    providerError: true,
  });
  assert.equal(warnings.length, 1, 'the duplicate failing provider warns only once');
  assert.match(String(warnings[0][0]), /查询提供商 alpha 模型列表失败/u);
  assert.match(String(warnings[0][1]), /alpha offline/u);
  assert.equal(isUsableTextModelEntry({ id: 'text-model', inputModalities: ['text'] }), true);
  assert.equal(isUsableTextModelEntry({ id: 'image-only', inputModalities: ['image'] }), false);
});

test('createModelScanner lets a caller treat a provider failure as fatal', async () => {
  const fatal = new Error('fallback deadline exceeded');
  const scanner = createModelScanner({
    llm: {
      async listProviders() {
        return [{ id: 'slow-provider' }];
      },
      async listModels() {
        throw fatal;
      },
    },
    onProviderError: () => false,
  });
  await assert.rejects(scanner.scan(), (error) => error === fatal);
});

test('recognizeWithVision does not call iterator.next() after abort and still releases the stream', async () => {
  const controller = new AbortController();
  let nextCalls = 0;
  let returned = false;
  const stream = (options) => {
    assert.equal(options.signal.aborted, false);
    controller.abort();
    assert.equal(options.signal.aborted, true, 'the internal stream signal follows the external abort');
    return {
      [Symbol.asyncIterator]() {
        return {
          next() {
            nextCalls += 1;
            throw new Error('next() must not be called after abort');
          },
          return() {
            returned = true;
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };
  };

  await assert.rejects(
    () => recognizeWithVisionWithPorts({
      ports: makeVisionPorts(stream),
      image: makeImage(),
      signal: controller.signal,
    }),
    OcrAbortedError,
  );
  assert.equal(nextCalls, 0);
  assert.equal(returned, true, 'stream cleanup still runs on abort');
});

test('recognizeWithVision stops advancing the stream when abort happens during chunk handling', async () => {
  const controller = new AbortController();
  let nextCalls = 0;
  let returned = false;
  let abortedDuringChunk = false;
  const stream = () => ({
    [Symbol.asyncIterator]() {
      return {
        next() {
          nextCalls += 1;
          if (nextCalls === 1) {
            return Promise.resolve({
              done: false,
              value: {
                type: 'text-delta',
                get text() {
                  abortedDuringChunk = true;
                  controller.abort();
                  return '已识别的部分';
                },
              },
            });
          }
          throw new Error('next() must not be called after abort');
        },
        return() {
          returned = true;
          return Promise.resolve({ done: true, value: undefined });
        },
      };
    },
  });

  await assert.rejects(
    () => recognizeWithVisionWithPorts({
      ports: makeVisionPorts(stream),
      image: makeImage(),
      signal: controller.signal,
    }),
    OcrAbortedError,
  );
  assert.equal(abortedDuringChunk, true);
  assert.equal(nextCalls, 1);
  assert.equal(returned, true, 'stream cleanup still runs after the abort');
});

test('recognizeWithVision keeps timeout classification and stream cleanup when the pending next() is interrupted', async () => {
  let nextCalls = 0;
  let returned = false;
  const stream = (options) => ({
    [Symbol.asyncIterator]() {
      return {
        next() {
          nextCalls += 1;
          return new Promise((_resolve, reject) => {
            const fail = () => reject(new Error('stream next() observed abort'));
            if (options.signal.aborted) {
              fail();
              return;
            }
            options.signal.addEventListener('abort', fail, { once: true });
          });
        },
        return() {
          returned = true;
          return Promise.resolve({ done: true, value: undefined });
        },
      };
    },
  });

  const outcome = await recognizeWithVisionWithPorts({
    ports: makeVisionPorts(stream),
    image: makeImage(),
    timeoutMs: 20,
  });
  assert.deepEqual(outcome, { ok: false, reason: 'vision-timeout' });
  assert.equal(nextCalls, 1);
  assert.equal(returned, true, 'stream cleanup still runs on timeout');
});

test('recognizeWithVision keeps its own finish-kind and stream-error policy through the shared collector', async () => {
  const cases = [
    [[{ type: 'text-delta', text: '半截' }, { type: 'finish', reason: { kind: 'max-tokens' } }], 'vision-finish-max-tokens'],
    [[{ type: 'finish', reason: { kind: 'tool-calls' } }], 'vision-finish-tool-calls'],
    [[{ type: 'finish', reason: { kind: 'aborted' } }], 'vision-finish-aborted'],
    [[{ type: 'text-delta', text: 'ok' }], 'vision-incomplete'],
    [[{ type: 'finish', reason: { kind: 42 } }], 'vision-incomplete'],
    [[{ type: 'finish', reason: { kind: { code: 'not-text' } } }], 'vision-incomplete'],
    [[{ type: 'finish', reason: { kind: 'x'.repeat(64) } }], `vision-finish-${'x'.repeat(32)}`],
  ];
  for (const [chunks, reason] of cases) {
    const outcome = await recognizeWithVisionWithPorts({
      ports: makeVisionPorts(() => (async function* () { yield* chunks; })()),
      image: makeImage(),
      timeoutMs: 500,
    });
    assert.deepEqual(outcome, { ok: false, reason }, reason);
  }

  const warnings = [];
  const rawFailure = { code: 'E_FIRST', message: 'first-secret' };
  const failed = await recognizeWithVisionWithPorts({
    ports: {
      ...makeVisionPorts(() => (async function* () {
        yield { type: 'error', failure: rawFailure };
        yield { type: 'error', failure: { code: 'E_SECOND', message: 'second' } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })()),
      logger: { warn: (...args) => warnings.push(args) },
    },
    image: makeImage(),
    timeoutMs: 500,
  });
  assert.deepEqual(failed, { ok: false, reason: 'vision-stream-error' });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'dsh-ypm-reply: 视觉模型 OCR 流返回错误');
  assert.equal(warnings[0][1], rawFailure, 'OCR logs the first raw error payload');

  const aborted = await recognizeWithVisionWithPorts({
    ports: makeVisionPorts(() => (async function* () {
      yield { type: 'abort' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })()),
    image: makeImage(),
    timeoutMs: 500,
  });
  assert.deepEqual(aborted, { ok: false, reason: 'vision-stream-aborted' });
});

test('normalizeOcrText preserves first-line indentation for vision output and stripped wrapper fences', () => {
  const raw = [
    '    function  demo() {',
    '      const  value = 1;  ',
    '        return value;',
    '    }  ',
  ].join('\n');
  const expected = [
    '    function  demo() {',
    '      const  value = 1;',
    '        return value;',
    '    }',
  ].join('\n');
  assert.equal(normalizeOcrText(raw, 'vision'), expected);
  assert.equal(normalizeOcrText('\n\n    indented  line  \n\n', 'vision'), '    indented  line');
  assert.equal(
    normalizeOcrText(raw, 'vision'),
    normalizeOcrText(raw, 'winrt-ocr'),
    'vision keeps the same first-line indentation as WinRT',
  );

  const wrapped = ['', '```text', '    第一行文字  ', '      第二行文字', '```', ''].join('\n');
  assert.equal(normalizeOcrText(wrapped, 'vision'), '    第一行文字\n      第二行文字');

  const wrappedCode = '```text\n' + raw + '\n```';
  assert.equal(
    normalizeOcrText(wrappedCode, 'vision'),
    '```text\n' + expected + '\n```',
    'a fenced code block stays content while its trailing spaces are trimmed',
  );
});

test('logger failures never interrupt OCR failure handling or fallback', async () => {
  const throwingLogger = {
    warn() {
      throw new Error('logger failed');
    },
  };

  const vision = await recognizeWithVisionWithPorts({
    ports: {
      ...makeVisionPorts(() => {
        throw new Error('vision stream failed');
      }),
      logger: throwingLogger,
    },
    image: makeImage(),
    timeoutMs: 1000,
  });
  assert.deepEqual(vision, { ok: false, reason: 'vision-error' });

  const combined = await recognizeImage({
    ports: { logger: throwingLogger },
    image: makeImage(),
    platform: 'win32',
    spawnImpl: createMockSpawn({ exitCode: 1, stderr: 'OCR_FAILED' }),
  });
  assert.equal(combined.ok, false);
  assert.equal(combined.statusCode, 502);
  assert.match(combined.error, /离线 OCR/u);
});

test('WinRT residue cleanup survives a throwing logger without an unhandled rejection', async () => {
  const controller = new AbortController();
  let attempts = 0;
  let capturedPath;
  const unlinkImpl = async () => {
    attempts += 1;
    const error = new Error('EBUSY: resource busy or locked');
    error.code = 'EBUSY';
    throw error;
  };
  try {
    const pending = recognizeWithWinRt({
      image: makeImage(),
      platform: 'win32',
      signal: controller.signal,
      spawnImpl: createMockSpawn({
        delayMs: 5000,
        onSpawn: ({ options }) => {
          capturedPath = options.env.YPM_OCR_IMAGE_PATH;
          queueMicrotask(() => controller.abort());
        },
      }),
      unlinkImpl,
      logger: { warn() { throw new Error('logger failed'); } },
    });
    await assert.rejects(() => pending, OcrAbortedError);

    for (let i = 0; i < 120 && attempts < 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(attempts >= 4, 'cleanup should exhaust its retries');
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    if (capturedPath) await unlink(capturedPath).catch(() => {});
  }
});

test('WinRT OCR never uses Object prototype properties as the temp-file extension', async () => {
  for (const mediaType of ['constructor', '__proto__', 'toString']) {
    let tempPath;
    const result = await recognizeWithWinRt({
      image: makeImage(PNG_BYTES, mediaType),
      platform: 'win32',
      spawnImpl: createMockSpawn({
        stdout: '原型防护',
        onSpawn: ({ options }) => { tempPath = options.env.YPM_OCR_IMAGE_PATH; },
      }),
    });
    assert.deepEqual(result, { ok: true, text: '原型防护', engine: 'winrt-ocr' }, mediaType);
    assert.match(tempPath, /\.png$/u, mediaType);
  }
});
