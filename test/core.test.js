import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CORE = join(ROOT, 'core');

function coreFiles() {
  const files = [];
  for (const entry of readdirSync(CORE, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(relative(ROOT, join(CORE, entry.name)).split(sep).join('/'));
    }
  }
  return files;
}

function importSpecifiers(source) {
  const specifiers = [];
  const staticImport = /\bfrom\s+['"]([^'"]+)['"]/gu;
  const dynamicImport = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu;
  for (const match of source.matchAll(staticImport)) specifiers.push(match[1]);
  for (const match of source.matchAll(dynamicImport)) specifiers.push(match[1]);
  return specifiers;
}

test('core imports only Node built-ins and relative core modules', () => {
  const files = coreFiles();
  assert.ok(files.includes('core/index.js'));
  assert.ok(files.includes('core/ocr.js'));
  for (const file of files) {
    const source = readFileSync(join(ROOT, file), 'utf8');
    const specifiers = importSpecifiers(source);
    for (const specifier of specifiers) {
      assert.ok(
        specifier.startsWith('node:') || specifier.startsWith('./'),
        `${file} imports a non-core module: ${specifier}`,
      );
    }
    assert.doesNotMatch(source, /@deepseek-ai\/|\bfrom\s+['"]cordis\b|\brequire\s*\(/u, `${file} references DSH runtime`);
  }
});

test('the core public subpath exports the pure API and loads assets with its own root', async () => {
  const core = await import('../core/index.js');
  const byName = await import('dsh-ypm-reply/core');
  for (const name of [
    'parseGeneratePayload', 'normalizeReply', 'buildSystemPrompt', 'collectReply',
    'parseOcrPayload', 'normalizeOcrText', 'recognizeImage', 'loadAssets',
    'toProviderId', 'normalizeModelSelection', 'isUsableTextModelEntry',
    'scanProviderModels', 'createModelScanner', 'clampTimeoutMs',
  ]) {
    assert.equal(typeof core[name], 'function', `missing core export: ${name}`);
    assert.equal(byName[name], core[name], `package ./core export drifted: ${name}`);
  }
  assert.equal(core.MAX_TIMER_DELAY_MS, 2_147_483_647);
  assert.equal(byName.MAX_TIMER_DELAY_MS, core.MAX_TIMER_DELAY_MS);
  const assets = core.loadAssets();
  assert.equal(assets.skillDescription.length > 0, true);
  assert.equal(assets.references.length, 6);
  assert.ok(assets.skillPath.endsWith('ypm_reply_skill.md'));
});

test('the compatibility lib shims expose the same functions as core', async () => {
  const core = await import('../core/index.js');
  const [contract, prompt, runtime, ocr] = await Promise.all([
    import('../lib/contract.js'),
    import('../lib/prompt.js'),
    import('../lib/runtime.js'),
    import('../lib/ocr.js'),
  ]);
  assert.equal(contract.parseGeneratePayload, core.parseGeneratePayload);
  assert.equal(prompt.buildSystemPrompt, core.buildSystemPrompt);
  assert.equal(runtime.collectReply, core.collectReply);
  assert.equal(runtime.SKILL_NAME, core.SKILL_NAME);
  assert.equal(ocr.parseOcrPayload, core.parseOcrPayload);
  assert.equal(ocr.recognizeWithWinRt, core.recognizeWithWinRt);
});

test('stream collector concatenates text deltas and keeps the first finish, error, and abort signals', async () => {
  const { createTextStreamCollector } = await import('../core/stream.js');
  const collector = createTextStreamCollector();
  collector.push({ type: 'text-delta', text: '第一段' });
  collector.push({ type: 'text-delta', index: 1 });
  collector.push({ type: 'text-delta', text: 42 });
  collector.push({ type: 'tool-calls' });
  collector.push(null);
  collector.push({ type: 'text-delta', text: '第二段' });
  collector.push({ type: 'finish', reason: { kind: 'stop' } });
  collector.push({ type: 'finish', reason: { kind: 'max-tokens' } });
  collector.push({ type: 'abort' });
  collector.push({ type: 'abort' });
  assert.equal(collector.text, '第一段第二段');
  assert.deepEqual(collector.finish, { kind: 'stop' });
  assert.equal(collector.aborted, true);
  assert.equal(collector.failure, undefined);
  assert.equal(collector.failureInfo, undefined);
});

test('stream collector keeps the first finish chunk even when its reason is missing', async () => {
  const { createTextStreamCollector } = await import('../core/stream.js');
  const collector = createTextStreamCollector();
  collector.push({ type: 'finish' });
  collector.push({ type: 'finish', reason: { kind: 'stop' } });
  assert.equal(collector.finish, undefined);
});

test('classifyFinishKind maps known kinds and never stringifies unknown values', async () => {
  const { classifyFinishKind } = await import('../core/stream.js');
  assert.equal(classifyFinishKind(undefined), 'missing');
  assert.equal(classifyFinishKind({}), 'missing');
  assert.equal(classifyFinishKind('stop'), 'missing');
  for (const kind of ['stop', 'aborted', 'max-tokens', 'error']) {
    assert.equal(classifyFinishKind({ kind }), kind);
  }
  assert.equal(classifyFinishKind({ kind: 'tool-calls' }), 'other');
  assert.equal(classifyFinishKind({ kind: null }), 'other');
  assert.equal(classifyFinishKind({ kind: '' }), 'other');
  let stringified = false;
  const hostile = {
    toString() { stringified = true; return 'stop'; },
    valueOf() { stringified = true; return 'stop'; },
  };
  assert.equal(classifyFinishKind({ kind: hostile }), 'other');
  assert.equal(stringified, false);
});

test('normalizeStreamFailure and the collector normalize error payloads with first-error-wins', async () => {
  const { createTextStreamCollector, normalizeStreamFailure } = await import('../core/stream.js');
  assert.deepEqual(
    normalizeStreamFailure({ code: 'HTTP_429', message: 'slow down' }),
    { code: 'HTTP_429', message: 'slow down' },
  );
  assert.deepEqual(normalizeStreamFailure({ message: 'no code' }), { code: 'STREAM_ERROR', message: 'no code' });
  assert.deepEqual(normalizeStreamFailure({ code: 'E_ONLY' }), { code: 'E_ONLY', message: '[object Object]' });
  assert.deepEqual(normalizeStreamFailure('boom'), { code: 'STREAM_ERROR', message: 'boom' });
  assert.deepEqual(normalizeStreamFailure(undefined), { code: 'STREAM_ERROR', message: 'undefined' });

  const fromError = createTextStreamCollector();
  const first = { code: 'E_FIRST', message: 'first' };
  fromError.push({ type: 'error', error: first });
  fromError.push({ type: 'error', error: { code: 'E_SECOND', message: 'second' } });
  assert.equal(fromError.failure, first);
  assert.deepEqual(fromError.failureInfo, { code: 'E_FIRST', message: 'first' });

  const fromFailure = createTextStreamCollector();
  const failureOnly = { message: 'from-failure' };
  fromFailure.push({ type: 'error', failure: failureOnly });
  fromFailure.push({ type: 'error', error: { code: 'E_LATE', message: 'late' } });
  assert.equal(fromFailure.failure, failureOnly);
  assert.deepEqual(fromFailure.failureInfo, { code: 'STREAM_ERROR', message: 'from-failure' });

  const fromChunk = createTextStreamCollector();
  fromChunk.push({ type: 'error', message: 'from-chunk' });
  assert.deepEqual(fromChunk.failureInfo, { code: 'STREAM_ERROR', message: 'from-chunk' });
});

test('collectTextStream derives the outcome from async and sync iterables', async () => {
  const { collectTextStream } = await import('../core/stream.js');
  async function* asyncStream() {
    yield { type: 'text-delta', text: '甲' };
    yield { type: 'unknown' };
    yield { type: 'text-delta', text: '乙' };
    yield { type: 'finish', reason: { kind: 'max-tokens' } };
  }
  assert.deepEqual(await collectTextStream(asyncStream()), {
    text: '甲乙',
    finish: { kind: 'max-tokens' },
    finishKind: 'max-tokens',
    failure: undefined,
    failureInfo: undefined,
    aborted: false,
  });
  assert.deepEqual(await collectTextStream([
    { type: 'abort' },
    { type: 'text-delta', text: '丙' },
    { type: 'finish', reason: { kind: 'stop' } },
  ]), {
    text: '丙',
    finish: { kind: 'stop' },
    finishKind: 'stop',
    failure: undefined,
    failureInfo: undefined,
    aborted: true,
  });
  await assert.rejects(() => collectTextStream({}), TypeError);
  await assert.rejects(() => collectTextStream(null), TypeError);
});

test('collectTextStream awaits abnormal-exit cleanup and does not close a normally completed iterator', async () => {
  const { collectTextStream } = await import('../core/stream.js');
  let normalReturns = 0;
  const completes = {
    [Symbol.asyncIterator]() {
      return {
        async next() { return { done: true, value: undefined }; },
        return() { normalReturns += 1; return { done: true, value: undefined }; },
      };
    },
  };
  assert.equal((await collectTextStream(completes)).finishKind, 'missing');
  assert.equal(normalReturns, 0);

  let stops = 0;
  let stoppedReturns = 0;
  let stopChecks = 0;
  const stoppable = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          stops += 1;
          return { done: false, value: { type: 'text-delta', text: `第${stops}段` } };
        },
        async return() {
          stoppedReturns += 1;
          return { done: true, value: undefined };
        },
      };
    },
  };
  const stopped = await collectTextStream(stoppable, {
    shouldStop: () => { stopChecks += 1; return stopChecks > 1; },
  });
  assert.equal(stopped.text, '第1段');
  assert.equal(stops, 1);
  assert.equal(stoppedReturns, 1);

  const boom = new Error('stream failed');
  let throwReturns = 0;
  const failing = {
    [Symbol.asyncIterator]() {
      return {
        next() { throw boom; },
        async return() {
          throwReturns += 1;
          throw new Error('cleanup failed too');
        },
      };
    },
  };
  await assert.rejects(() => collectTextStream(failing), error => error === boom);
  assert.equal(throwReturns, 1, 'cleanup rejection is swallowed and must not hide the stream error');
});

test('collectTextStream can detach iteration cleanup like the OCR abort path', async () => {
  const { collectTextStream } = await import('../core/stream.js');
  let returnCalls = 0;
  let releaseReturn;
  const stubborn = {
    [Symbol.asyncIterator]() {
      return {
        async next() { return { done: true, value: undefined }; },
        return() {
          returnCalls += 1;
          return new Promise((resolve) => { releaseReturn = resolve; });
        },
      };
    },
  };
  const completed = await collectTextStream(stubborn, { cleanup: 'detach' });
  assert.equal(completed.finishKind, 'missing');
  assert.equal(returnCalls, 1, 'detached cleanup runs even after normal completion');
  releaseReturn({ done: true, value: undefined });

  let rejectingReturns = 0;
  const rejecting = {
    [Symbol.asyncIterator]() {
      return {
        async next() { return { done: false, value: { type: 'text-delta', text: 'ok' } }; },
        return() {
          rejectingReturns += 1;
          return Promise.reject(new Error('cleanup failed'));
        },
      };
    },
  };
  let calls = 0;
  const outcome = await collectTextStream(rejecting, {
    shouldStop: () => { calls += 1; return calls > 1; },
    cleanup: 'detach',
  });
  assert.equal(outcome.text, 'ok');
  assert.equal(rejectingReturns, 1);
  await new Promise((resolve) => setTimeout(resolve, 0));

  let syncThrowingReturns = 0;
  const blocking = {
    [Symbol.asyncIterator]() {
      return {
        async next() { return { done: true, value: undefined }; },
        return() {
          syncThrowingReturns += 1;
          throw new Error('cleanup threw synchronously');
        },
      };
    },
  };
  assert.equal((await collectTextStream(blocking, { cleanup: 'detach' })).finishKind, 'missing');
  assert.equal(syncThrowingReturns, 1);
});

test('collectTextStream routes next() through the injected wait so callers keep abort-aware reads', async () => {
  const { collectTextStream } = await import('../core/stream.js');
  let defaultNextCalls = 0;
  const custom = {
    [Symbol.asyncIterator]() {
      return {
        next() {
          defaultNextCalls += 1;
          throw new Error('default next must not be called');
        },
      };
    },
  };
  let injectedCalls = 0;
  const outcome = await collectTextStream(custom, {
    next: async () => {
      injectedCalls += 1;
      return injectedCalls === 1
        ? { done: false, value: { type: 'text-delta', text: '注入' } }
        : { done: true, value: undefined };
    },
  });
  assert.equal(outcome.text, '注入');
  assert.equal(defaultNextCalls, 0);
  assert.equal(injectedCalls, 2);
});

test('clampTimeoutMs bounds timer delays safely and matches boundedOcrTimeoutMs', async () => {
  const { clampTimeoutMs, MAX_TIMER_DELAY_MS } = await import('../core/timeout.js');
  const { boundedOcrTimeoutMs, MAX_TIMER_DELAY_MS: ocrMaxDelay } = await import('../core/ocr.js');
  const core = await import('../core/index.js');

  assert.equal(MAX_TIMER_DELAY_MS, 2_147_483_647);
  assert.equal(ocrMaxDelay, MAX_TIMER_DELAY_MS);
  assert.equal(core.clampTimeoutMs, clampTimeoutMs);
  assert.equal(core.MAX_TIMER_DELAY_MS, MAX_TIMER_DELAY_MS);

  for (const maxInput of [
    undefined, null, NaN, Infinity, 'Infinity', '', '   ', 'abc', false, true, [], {},
    MAX_TIMER_DELAY_MS, MAX_TIMER_DELAY_MS + 1, '2147483648',
  ]) {
    assert.equal(clampTimeoutMs(maxInput), MAX_TIMER_DELAY_MS, `max clamp for ${String(maxInput)}`);
    assert.equal(boundedOcrTimeoutMs(maxInput), MAX_TIMER_DELAY_MS, `ocr wrapper max clamp for ${String(maxInput)}`);
  }

  for (const immediateInput of [0, -0, -1, -Infinity, '-Infinity', '0', ' -5 ']) {
    assert.equal(clampTimeoutMs(immediateInput), 0, `immediate for ${String(immediateInput)}`);
    assert.equal(boundedOcrTimeoutMs(immediateInput), 0, `ocr wrapper immediate for ${String(immediateInput)}`);
  }

  assert.equal(clampTimeoutMs(25), 25);
  assert.equal(clampTimeoutMs(' 25 '), 25);
  assert.equal(clampTimeoutMs(1.5), 1.5);
  assert.equal(boundedOcrTimeoutMs(25), 25);
});
