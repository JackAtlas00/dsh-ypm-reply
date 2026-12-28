import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ModelReplyError,
  collectReply,
  describeModelFailure,
  loadAssets,
} from '../lib/runtime.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VALID = {
  effort: 'low',
  occasion: 'group',
  target: 'A',
  text: '请把对方原话贴在这里',
};

const assets = Object.freeze({
  skillBody: '# 主 skill\n正文标记 SKILL_BODY\n\n## 10. 案例沉淀\n插件不执行此流程。',
  references: Object.freeze([
    Object.freeze({ label: '参考：一号', content: '参考正文 REF_ONE' }),
    Object.freeze({ label: '参考：二号', content: '参考正文 REF_TWO' }),
  ]),
  memes: '彩蛋正文 MEME_BODY',
});

function streamOf(chunks, onOptions) {
  return {
    stream(options) {
      onOptions?.(options);
      return (async function* generate() {
        for (const chunk of chunks) yield chunk;
      })();
    },
  };
}

function finish(kind, failure) {
  return { type: 'finish', reason: failure === undefined ? { kind } : { kind, failure } };
}

function text(value) {
  return { type: 'text-delta', index: 0, text: value };
}

test('loadAssets reads the main skill, six references and the Easter egg library', () => {
  const loaded = loadAssets(ROOT);
  assert.equal(loaded.skillPath, join(ROOT, '.agents', 'skills', 'ypm_reply_skill.md'));
  assert.equal(loaded.skillBody.startsWith('# 哈克回函'), true);
  assert.equal(loaded.skillDescription.length > 0, true);
  assert.equal(loaded.references.length, 6);
  assert.equal(loaded.references.every(reference => reference.label.startsWith('参考：') && reference.content.length > 0), true);
  assert.equal(loaded.memes.length > 0, true);
  assert.equal(Object.isFrozen(loaded), true);
  assert.equal(Object.isFrozen(loaded.references), true);
  assert.equal(Object.isFrozen(loaded.references[0]), true);
});

test('loadAssets reports a missing package root', () => {
  assert.throws(() => loadAssets(join(ROOT, 'this-directory-does-not-exist')), /ENOENT/u);
});

function withTempRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'ypm-reply-runtime-'));
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeFixture(root, overrides = {}) {
  const skill = overrides.skill ?? '---\nname: ypm-reply-skill\ndescription: 测试用描述\n---\n# 正文\n\n## 10. 案例沉淀\n';
  const refs = overrides.refs ?? {
    'card-index.md': 'card',
    'tone-rules.md': 'tone',
    'guardrails.md': 'guardrails',
    'hacker-media.md': 'hacker',
    'humphrey-crisis.md': 'humphrey',
    'cases/erp-group.md': 'erp',
    'memes.md': 'memes',
  };
  const skillDir = join(root, '.agents', 'skills');
  mkdirSync(join(skillDir, 'ypm-reply-skill', 'references', 'cases'), { recursive: true });
  writeFileSync(join(skillDir, 'ypm_reply_skill.md'), skill, 'utf8');
  for (const [file, content] of Object.entries(refs)) {
    writeFileSync(join(skillDir, 'ypm-reply-skill', 'references', ...file.split('/')), content, 'utf8');
  }
}

test('loadAssets validates the packaged skill frontmatter and non-empty files', () => {
  withTempRoot((root) => {
    writeFixture(root);
    const loaded = loadAssets(root);
    assert.equal(loaded.skillDescription, '测试用描述');
    assert.equal(loaded.skillBody, '# 正文\n\n## 10. 案例沉淀');
    assert.equal(loaded.references.length, 6);
    assert.equal(loaded.memes, 'memes');
  });

  for (const [label, overrides, pattern] of [
    ['wrong skill name', { skill: '---\nname: other\ndescription: x\n---\n# 正文\n' }, /name: ypm-reply-skill/u],
    ['missing description', { skill: '---\nname: ypm-reply-skill\n---\n# 正文\n' }, /缺少 description/u],
    ['empty skill body', { skill: '---\nname: ypm-reply-skill\ndescription: x\n---\n  \n' }, /正文为空/u],
    ['empty reference', { refs: { 'card-index.md': ' ', 'tone-rules.md': 'x', 'guardrails.md': 'x', 'hacker-media.md': 'x', 'humphrey-crisis.md': 'x', 'cases/erp-group.md': 'x', 'memes.md': 'x' } }, /参考文件为空：card-index\.md/u],
    ['empty memes', { refs: { 'card-index.md': 'x', 'tone-rules.md': 'x', 'guardrails.md': 'x', 'hacker-media.md': 'x', 'humphrey-crisis.md': 'x', 'cases/erp-group.md': 'x', 'memes.md': ' ' } }, /参考文件为空：memes\.md/u],
  ]) {
    withTempRoot((root) => {
      writeFixture(root, overrides);
      assert.throws(() => loadAssets(root), pattern, label);
    });
  }
});

test('loadAssets reads folded, literal and plain multiline descriptions', () => {
  for (const [description, expected] of [
    ['description: >\n  第一行\n  第二行', '第一行 第二行'],
    ['description: >\n  第一行\n  第二行\n\n  第三段', '第一行 第二行\n第三段'],
    ['description: >2\n  第一行\n  第二行', '第一行 第二行'],
    ['description: |2\n  第一行\n  第二行', '第一行\n第二行'],
    ['description: >-2\n  第一行\n  第二行', '第一行 第二行'],
    ['description: |\n  第一行\n  第二行', '第一行\n第二行'],
    ['description: 第一行\n  第二行', '第一行 第二行'],
    ['description:\n  第一行\n  第二行', '第一行 第二行'],
  ]) {
    withTempRoot((root) => {
      writeFixture(root, {
        skill: `---\nname: ypm-reply-skill\n${description}\n---\n# 正文\n\n## 10. 案例沉淀\n`,
      });
      assert.equal(loadAssets(root).skillDescription, expected);
    });
  }
});

test('loadAssets rejects a main skill whose excluded section heading is missing or renamed', () => {
  for (const [label, heading] of [
    ['missing', ''],
    ['renamed', '\n## 10. 案例归档\n'],
    ['demoted', '\n### 10. 案例沉淀\n'],
  ]) {
    withTempRoot((root) => {
      writeFixture(root, {
        skill: `---\nname: ypm-reply-skill\ndescription: x\n---\n# 正文\n${heading}`,
      });
      assert.throws(
        () => loadAssets(root),
        /缺少插件边界引用的章节标题.*10\. 案例沉淀/u,
        label,
      );
    });
  }
});

test('collectReply refuses assets whose main skill lost an excluded section heading', async () => {
  const model = { provider: 'p', model: 'm' };
  const llm = streamOf([finish('stop')], () => {
    throw new Error('llm.stream must not be called');
  });
  await assert.rejects(
    () => collectReply({
      llm,
      model,
      payload: VALID,
      assets: { ...assets, skillBody: '# 主 skill\n正文标记 SKILL_BODY' },
    }),
    /缺少插件边界引用的章节标题.*10\. 案例沉淀/u,
  );
});

test('collectReply sends exactly one text-only request with the chosen effort', async () => {
  let captured;
  let yielded = 0;
  const signal = new AbortController().signal;
  const model = Object.freeze({ provider: 'test-provider', model: 'test-model', reasoningEffort: 'high' });
  const llm = streamOf([
    { type: 'block-start', index: 0, blockType: 'text' },
    text('不要显示的思考'),
    { type: 'reasoning-delta', index: 1, text: '不透传的推理' },
    text('这是前言。\n【可发】\n王哥，我确认一下排期。'),
    finish('stop'),
  ], (options) => {
    captured = options;
    yielded += 1;
  });

  const reply = await collectReply({
    llm,
    model,
    payload: VALID,
    assets,
    signal,
  });

  assert.equal(reply, '【可发】\n王哥，我确认一下排期。');
  assert.equal(yielded, 1);
  assert.deepEqual(Object.keys(captured).sort(), [
    'messages', 'model', 'provider', 'reasoningEffort', 'signal', 'system',
  ]);
  assert.equal(captured.provider, 'test-provider');
  assert.equal(captured.model, 'test-model');
  assert.equal(captured.reasoningEffort, 'low');
  assert.equal(captured.signal, signal);
  assert.deepEqual(captured.messages, [{
    role: 'user',
    content: [{ type: 'text', text: VALID.text }],
  }]);
  assert.equal(model.reasoningEffort, 'high', 'the source model selection must not be mutated');
  assert.match(captured.system, /SKILL_BODY/u);
  assert.match(captured.system, /REF_ONE/u);
  assert.match(captured.system, /REF_TWO/u);
  assert.doesNotMatch(captured.system, /MEME_BODY/u);
});

test('collectReply attaches memes only when the pasted text contains a trigger', async () => {
  let captured;
  const model = { provider: 'p', model: 'm' };
  const payload = { ...VALID, text: '帮个忙，来点彩蛋吧', effort: 'high' };
  await collectReply({
    llm: streamOf([text('【可发】\n好的。'), finish('stop')], (options) => { captured = options; }),
    model,
    payload,
    assets,
  });
  assert.match(captured.system, /MEME_BODY/u);
  assert.match(captured.system, /参考：彩蛋库（memes\.md）/u);
  assert.equal(captured.reasoningEffort, 'high');
});

test('collectReply rejects a missing model before starting a stream', async () => {
  let called = false;
  const llm = streamOf([], () => { called = true; });
  for (const model of [undefined, null, {}, { provider: '', model: 'm' }, { provider: 'p', model: '' }]) {
    await assert.rejects(
      () => collectReply({ llm, model, payload: VALID, assets }),
      error => error instanceof ModelReplyError && /还没有可用模型/u.test(error.message),
    );
  }
  assert.equal(called, false);
});

test('collectReply reports an incomplete stream and non-stop finishes', async () => {
  const model = { provider: 'p', model: 'm' };
  const cases = [
    [[text('【可发】\n半截')], /异常中断/u],
    [[text('【可发】\n半截'), finish('aborted', { code: 'ABORTED', message: 'cancelled' })], /已取消生成/u],
    [[text('【可发】\n半截'), finish('max-tokens')], /模型输出被截断，请重试；若反复出现，请把原话精简后再试。/u],
    [[text('【可发】\n半截'), finish('tool-calls')], /^模型没有正常结束，请重试。$/u],
  ];
  for (const [chunks, pattern] of cases) {
    await assert.rejects(
      () => collectReply({ llm: streamOf(chunks), model, payload: VALID, assets }),
      error => error instanceof ModelReplyError && pattern.test(error.message),
    );
  }
  const hostileKind = { toString() { return 'SECRET_KIND'; } };
  await assert.rejects(
    () => collectReply({ llm: streamOf([finish(hostileKind)]), model, payload: VALID, assets }),
    error => error instanceof ModelReplyError
      && error.message === '模型没有正常结束，请重试。'
      && !error.message.includes('SECRET_KIND'),
  );
});

test('collectReply classifies provider failures without leaking stack traces', async () => {
  const model = { provider: 'p', model: 'm' };
  const cases = [
    ['reasoning effort high is not supported', /不支持所选的推理档/u],
    ['invalid api key', /认证失败/u],
    ['rate limit exceeded', /限流或额度不足/u],
    ['provider unavailable', /模型调用失败（E_TEST）。/u],
  ];
  for (const [message, pattern] of cases) {
    const failure = { code: 'E_TEST', message: `SECRET ${message} sk-test-secret` };
    await assert.rejects(
      () => collectReply({ llm: streamOf([finish('error', failure)]), model, payload: VALID, assets }),
      error => error instanceof ModelReplyError
        && pattern.test(error.message)
        && !error.message.includes('    at ')
        && !error.message.includes('SECRET')
        && !error.message.includes('sk-test-secret'),
      message,
    );
  }
});

test('collectReply converts a thrown provider error and honours abort', async () => {
  const model = { provider: 'p', model: 'm' };
  const throwing = {
    stream() {
      return (async function* generate() {
        yield text('【可发】\n');
        throw Object.assign(new Error('too many requests'), { code: 'HTTP_429' });
      })();
    },
  };
  await assert.rejects(
    () => collectReply({ llm: throwing, model, payload: VALID, assets }),
    error => error instanceof ModelReplyError && /限流或额度不足/u.test(error.message),
  );

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => collectReply({ llm: throwing, model, payload: VALID, assets, signal: controller.signal }),
    error => error instanceof ModelReplyError && /已取消生成/u.test(error.message),
  );
});

test('collectReply stops before the model call when already aborted', async () => {
  let called = false;
  const controller = new AbortController();
  controller.abort();
  const llm = {
    stream() {
      called = true;
      throw new Error('must not be called');
    },
  };
  await assert.rejects(
    () => collectReply({
      llm,
      model: { provider: 'p', model: 'm' },
      payload: VALID,
      assets,
      signal: controller.signal,
    }),
    error => error instanceof ModelReplyError && /已取消生成/u.test(error.message),
  );
  assert.equal(called, false);
});

test('collectReply turns a missing llm.stream into a safe model-runtime error', async () => {
  await assert.rejects(
    () => collectReply({
      llm: {},
      model: { provider: 'p', model: 'm' },
      payload: VALID,
      assets,
    }),
    error => error instanceof ModelReplyError
      && error.message === '模型运行时不可用，请检查 DSH 的模型配置后重试。',
  );
});

test('collectReply surfaces the first error chunk, and treats an abort chunk as cancellation', async () => {
  const model = { provider: 'p', model: 'm' };
  await assert.rejects(
    () => collectReply({
      llm: streamOf([
        text('【可发】\n半截'),
        { type: 'error', error: { code: 'E_STREAM', message: 'provider-secret' } },
        text('后文不应覆盖首个错误'),
        finish('stop'),
      ]),
      model,
      payload: VALID,
      assets,
    }),
    error => error instanceof ModelReplyError
      && /模型调用失败（E_STREAM）。/u.test(error.message)
      && !error.message.includes('provider-secret'),
  );
  await assert.rejects(
    () => collectReply({
      llm: streamOf([text('【可发】\n半截'), { type: 'abort' }, finish('stop')]),
      model,
      payload: VALID,
      assets,
    }),
    error => error instanceof ModelReplyError && /已取消生成/u.test(error.message),
  );
});

test('collectReply normalizes error chunk payloads without code or message fields', async () => {
  const model = { provider: 'p', model: 'm' };
  const cases = [
    [{ type: 'error', failure: { message: 'rate limit exceeded' } }, /限流或额度不足/u],
    [{ type: 'error', failure: 'rate limit exceeded' }, /限流或额度不足/u],
    [{ type: 'error', message: 'rate limit exceeded' }, /限流或额度不足/u],
  ];
  for (const [chunk, pattern] of cases) {
    await assert.rejects(
      () => collectReply({
        llm: streamOf([text('【可发】\n半截'), chunk, finish('stop')]),
        model,
        payload: VALID,
        assets,
      }),
      error => error instanceof ModelReplyError && pattern.test(error.message),
    );
  }
});

test('collectReply validates the request payload and packaged assets before touching the model', async () => {
  const model = { provider: 'p', model: 'm' };
  const llm = streamOf([finish('stop')], () => { throw new Error('llm.stream must not be called'); });
  for (const payload of [
    null,
    undefined,
    {},
    { ...VALID, text: '' },
    { ...VALID, text: '   ' },
    { ...VALID, effort: 'max' },
    { ...VALID, occasion: 'dm' },
    { ...VALID, target: 'F' },
  ]) {
    await assert.rejects(
      () => collectReply({ llm, model, payload, assets }),
      error => error instanceof ModelReplyError && /缺少有效的内容或选项/u.test(error.message),
    );
  }
  for (const brokenAssets of [
    null,
    {},
    { ...assets, references: 'not-an-array' },
    { ...assets, references: [null] },
    { ...assets, references: [{ label: 'ok', content: 42 }] },
    { ...assets, memes: 42 },
  ]) {
    await assert.rejects(
      () => collectReply({ llm, model, payload: VALID, assets: brokenAssets }),
      error => error instanceof ModelReplyError && /插件资源不完整/u.test(error.message),
    );
  }
});

test('collectReply rejects an unusable model reply with a user-facing error', async () => {
  const model = { provider: 'p', model: 'm' };
  await assert.rejects(
    () => collectReply({
      llm: streamOf([text('这里没有格式标记。'), finish('stop')]),
      model,
      payload: VALID,
      assets,
    }),
    error => error instanceof ModelReplyError && error.message === '模型返回的内容不是可用的回函，请再试一次。',
  );
});

test('describeModelFailure shows only a short code and never provider prose', () => {
  assert.equal(describeModelFailure(undefined), '模型调用失败，请稍后重试。');
  assert.equal(describeModelFailure({ code: 'E_BAD', message: '' }), '模型调用失败（E_BAD）。');
  assert.equal(describeModelFailure({ message: '某服务暂时不可用' }), '模型调用失败，请稍后重试。');
  const long = describeModelFailure({ code: 'X'.repeat(200), message: 'Y'.repeat(500) });
  assert.equal(long, '模型调用失败，请稍后重试。');
  assert.equal(long.includes('Y'), false);
  assert.equal(
    describeModelFailure({ code: 'E_INVALID_URL https://user:token@host', message: '' }),
    '模型调用失败，请稍后重试。',
  );
  const wrongEffort = describeModelFailure(
    { message: 'reasoning effort high is not supported' },
    'high',
  );
  assert.match(wrongEffort, /推理档 high/u);
  assert.doesNotMatch(wrongEffort, /low \/ high/u);
  assert.match(
    describeModelFailure({ message: 'does not support reasoning effort' }, 'high'),
    /推理档 high/u,
  );
  for (const failure of [
    { message: 'reasoning_effort is not supported' },
    { code: 'reasoning_effort' },
    { code: 'unsupported_reasoning_effort' },
    { code: 'INVALID_REASONING_EFFORT' },
    { message: 'unsupported_reasoning_effort' },
    { code: 'reasoning_effort_not_supported' },
    { code: 'EFFORT_NOT_SUPPORTED' },
    { code: 'reasoning_effort_not_available' },
    { message: 'EFFORT_NOT_SUPPORTED' },
    { message: 'reasoning_effort_not_available' },
    { code: 'EFFORT_DOES_NOT_SUPPORT' },
  ]) {
    assert.match(
      describeModelFailure(failure, 'high'),
      /推理档 high/u,
      JSON.stringify(failure),
    );
  }
  assert.match(describeModelFailure({ message: 'authentication failed' }), /认证失败/u);
  assert.match(describeModelFailure({ code: 'UnauthorizedError' }), /认证失败/u);
  assert.match(describeModelFailure({ message: 'not authenticated' }), /认证失败/u);
  assert.match(describeModelFailure({ message: 'authorization failed' }), /认证失败/u);
  assert.match(describeModelFailure({ message: 'request was not authorized' }), /认证失败/u);
  assert.match(describeModelFailure({ message: 'missing authorization header' }), /认证失败/u);
  assert.match(describeModelFailure({ code: 'RATE_LIMITED', message: '' }), /限流或额度不足/u);
  assert.match(describeModelFailure({ message: 'rateLimited' }), /限流或额度不足/u);
  assert.match(describeModelFailure({ code: 'rateLimitExceeded' }), /限流或额度不足/u);
  assert.match(describeModelFailure({ code: 'rateLimitError' }), /限流或额度不足/u);
  assert.match(describeModelFailure({ code: 'RateLimitExceededException' }), /限流或额度不足/u);
  assert.equal(describeModelFailure({ code: '  E_PAD  ', message: '' }), '模型调用失败（E_PAD）。');
  assert.equal(
    describeModelFailure({ code: 'X'.repeat(61), message: '' }),
    '模型调用失败，请稍后重试。',
  );
});

test('describeModelFailure does not over-classify ordinary provider prose', () => {
  for (const message of [
    'Failed to generate an author profile after effort estimate',
    'connection failed after three efforts; unknown host',
    'reasoning effort tracking invalidated by retry',
    'reasoning_effort_invalidated_by_retry',
    'EFFORT_UNKNOWNING',
    'effort_notification_sent',
  ]) {
    assert.equal(
      describeModelFailure({ code: 'E_PLAIN', message }),
      '模型调用失败（E_PLAIN）。',
      message,
    );
  }
  assert.equal(
    describeModelFailure({ code: 'E4290', message: 'quotation service returned E4290' }),
    '模型调用失败（E4290）。',
  );
  for (const message of [
    'model id gateway-403-pro answered successfully',
    'usage report shows 4290 tokens consumed',
    'the header x-4290 was returned',
  ]) {
    assert.equal(
      describeModelFailure({ code: 'E_PLAIN', message }),
      '模型调用失败（E_PLAIN）。',
      message,
    );
  }
});

test('describeModelFailure recognizes explicit HTTP status wording only at word boundaries', () => {
  for (const [failure, expected] of [
    [{ code: 'HTTP_403', message: 'secret' }, /认证失败/u],
    [{ message: 'HTTP status: 401' }, /认证失败/u],
    [{ message: 'upstream returned code 429' }, /限流或额度不足/u],
    [{ message: 'status=429' }, /限流或额度不足/u],
    [{ message: 'HTTP 429 Too Many Requests' }, /限流或额度不足/u],
  ]) {
    assert.match(describeModelFailure(failure), expected, JSON.stringify(failure));
  }
});

test('describeModelFailure recognizes ERR and error prefixed numeric codes', () => {
  for (const failure of [
    { code: 'ERR_401' },
    { code: 'ERR_403', message: '' },
    { code: 'err_401' },
    { code: 'ERR-401' },
    { message: 'ERR_401' },
    { code: 'ERROR_401' },
    { code: 'ERRCODE_403' },
    { code: 'error 401' },
  ]) {
    assert.match(describeModelFailure(failure), /认证失败/u, JSON.stringify(failure));
  }
  for (const failure of [
    { code: 'ERR_429' },
    { code: 'err_429' },
    { code: 'ERR-429' },
    { message: 'ERR_429' },
    { code: 'error429' },
    { code: 'ERR_CODE_429' },
    { message: 'err: 429' },
    { message: 'error code 429' },
  ]) {
    assert.match(describeModelFailure(failure), /限流或额度不足/u, JSON.stringify(failure));
  }
});

test('describeModelFailure recognizes normalized camelCase HTTP status codes', () => {
  for (const failure of [
    { code: 'HttpError401' },
    { code: 'HTTPError403' },
    { message: 'HttpError401' },
    { message: 'Error403' },
  ]) {
    assert.match(describeModelFailure(failure), /认证失败/u, JSON.stringify(failure));
  }
  for (const failure of [
    { code: 'HttpError429' },
    { message: 'HttpError429' },
    { code: 'httpError429' },
  ]) {
    assert.match(describeModelFailure(failure), /限流或额度不足/u, JSON.stringify(failure));
  }
});

test('describeModelFailure does not treat err-like words as status codes without the full code', () => {
  for (const message of [
    'error page total 401 hits',
    'errors 429 were logged',
    'interr 401 occurred',
    'error 4010 tokens consumed',
    'errata 403 entries listed',
  ]) {
    assert.equal(
      describeModelFailure({ code: 'E_PLAIN', message }),
      '模型调用失败（E_PLAIN）。',
      message,
    );
  }
  for (const code of ['MERR_401', 'NOTERR_429', 'E_ERR_4010']) {
    assert.equal(
      describeModelFailure({ code, message: '' }),
      `模型调用失败（${code}）。`,
      code,
    );
  }
});
