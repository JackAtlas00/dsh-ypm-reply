import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EFFORT_OPTIONS,
  MAX_INPUT_CHARS,
  OCCASION_OPTIONS,
  TARGET_OPTIONS,
} from '../lib/contract.js';
import { createClientHarness, SUCCESS_REPLY } from './helpers/client-harness.js';

function boot(options = {}, props = {}) {
  const harness = createClientHarness(options);
  harness.render({ sessionId: 'session-a', language: 'zh', ...props });
  return harness;
}

function openPanel(harness) {
  harness.clickByClass('ypm-reply-launcher');
  harness.render();
  return harness;
}

function successResponse(text = SUCCESS_REPLY) {
  return {
    ok: true,
    value: { commandId: 'cmd-1', result: { kind: 'success', text } },
  };
}

function readyToSubmit(harness, draft = '王哥，你抽空把报表整理一下，明早给我。') {
  openPanel(harness);
  harness.chooseAll({ effort: 'high', occasion: 'private', target: 'C' });
  harness.setDraft(draft);
  return harness;
}

function optionsOf(select) {
  return Array.from(select.props.children, (option) => ({
    value: option.props.value,
    disabled: option.props.disabled === true,
    text: normalizeText(option.props.children),
  }));
}

function normalizeText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n');
}

function trackBodyAppends(harness) {
  const nodes = [];
  const original = harness.document.body.appendChild;
  harness.document.body.appendChild = function append(node) {
    nodes.push(node);
    return original.call(this, node);
  };
  return nodes;
}

test('client injects one localized dock and registers exactly one style', () => {
  const harness = boot();

  assert.deepEqual(Array.from(harness.moduleExports.inject), [
    'slots',
    'locale',
    'remote',
    'remote.commands',
  ]);
  assert.equal(typeof harness.moduleExports.apply, 'function');
  assert.equal(harness.registered.length, 1);
  const { definition, component } = harness.registered[0];
  assert.equal(definition.name, 'conversation.composer.dock');
  assert.equal(definition.id, 'ypm-reply');
  assert.equal(definition.order, 30);
  assert.equal(definition.locale, 'dsh-ypm-reply');
  assert.equal(typeof component, 'function');

  assert.equal(harness.locale.ns, 'dsh-ypm-reply');
  assert.equal(harness.headChildren.length, 1);
  const style = harness.headChildren[0];
  assert.equal(style.tag, 'style');
  assert.equal(style.attrs['data-ypm-reply'], 'style');
  assert.match(style.textContent, /\.ypm-reply-launcher\s*\{/u);
  assert.match(style.textContent, /\.ypm-reply-panel\s*\{/u);
  assert.match(style.textContent, /position:\s*fixed/u);
  assert.match(style.textContent, /@media\s*\(max-width:\s*520px\)/u);
  assert.deepEqual(
    harness.effectCleanups.map((entry) => entry.label),
    ['ypm-reply: dictionaries', 'ypm-reply: styles'],
  );
});

test('Chinese and English dictionaries have matching keys and placeholders', () => {
  const harness = boot();
  const { zh, en } = harness.locale.dict;
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of Object.keys(zh)) {
    assert.equal(typeof zh[key], 'string', `zh.${key}`);
    assert.equal(typeof en[key], 'string', `en.${key}`);
    assert.ok(zh[key].trim().length > 0, `zh.${key} is empty`);
    assert.ok(en[key].trim().length > 0, `en.${key} is empty`);
    assert.deepEqual(
      [...zh[key].matchAll(/\{(\w+)\}/gu)].map((match) => match[1]).sort(),
      [...en[key].matchAll(/\{(\w+)\}/gu)].map((match) => match[1]).sort(),
      `placeholder mismatch for ${key}`,
    );
  }
  const literals = [...harness.sources.matchAll(/\bt\(\s*'([^']+)'/gu)].map((match) => match[1]);
  assert.ok(literals.length > 20);
  for (const key of new Set(literals)) {
    assert.ok(Object.hasOwn(zh, key), `missing zh key ${key}`);
    assert.ok(Object.hasOwn(en, key), `missing en key ${key}`);
  }
  for (const target of ['A', 'B', 'C', 'D', 'E']) {
    assert.ok(Object.hasOwn(zh, `target${target}`));
    assert.ok(Object.hasOwn(en, `target${target}`));
  }
});

test('the floating window starts closed, portal-mounted, and has no selected defaults', () => {
  const harness = boot();
  assert.equal(harness.byClass('ypm-reply-panel'), undefined);
  assert.equal(harness.byClass('ypm-reply-launcher').props['aria-expanded'], 'false');
  assert.equal(harness.listeners.get('keydown')?.size ?? 0, 0);

  openPanel(harness);
  const panel = harness.byClass('ypm-reply-panel');
  assert.ok(panel);
  assert.equal(panel.tag, 'div');
  assert.equal(panel.props.role, 'dialog');
  assert.equal(panel.props['aria-modal'], undefined);
  assert.equal(panel.props.onKeyDown, undefined);
  assert.equal(panel.props.tabIndex, -1);
  assert.equal(panel.props['data-ypm-reply'], 'panel');
  assert.equal(harness.byClass('ypm-reply-launcher').props['aria-expanded'], 'true');
  assert.equal(harness.listeners.get('keydown')?.size ?? 0, 1);
  assert.equal(harness.bodyChildren.length, 0, 'the panel itself is portaled by the fake renderer');

  const selects = harness.findAllByTag('select');
  assert.equal(selects.length, 3);
  const expected = [
    ['', 'low', 'high'],
    ['', 'group', 'private'],
    ['', 'A', 'B', 'C', 'D', 'E'],
  ];
  selects.forEach((select, index) => {
    assert.equal(select.props.value, '', `select ${index} must start unselected`);
    assert.equal(select.props['aria-required'], 'true');
    assert.equal(Boolean(select.props.disabled), false);
    assert.deepEqual(Array.from(selects[index].props.children, (option) => option.props.value), expected[index]);
    assert.equal(selects[index].props.children[0].props.disabled, true);
  });
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.equal(normalizeText(harness.byClass('ypm-reply-submit').props.children), '生成回函');
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-incomplete').props.children),
    '请先亲自选好推理档、发送场合和目标，并填写对方原话。',
  );
  const textarea = harness.findAllByTag('textarea')[0];
  const textLabel = harness.findAllByTag('label').find(label => label.props.htmlFor === textarea.props.id);
  const meta = harness.byClass('ypm-reply-meta');
  assert.ok(textLabel);
  assert.equal(textLabel.props.className, 'ypm-reply-label');
  assert.equal(normalizeText(textLabel.props.children), '对方原话');
  assert.equal(typeof meta.props.children[0].props.id, 'string');
  assert.equal(textarea.props['aria-describedby'], meta.props.children[0].props.id);
  assert.equal(meta.props.children[1].props['aria-live'], 'polite');
});

test('all three selections and non-empty wording are required before generation', () => {
  const harness = boot({}, {});
  openPanel(harness);
  harness.setDraft('  王哥，你抽空把报表整理一下。  ');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);

  harness.setSelect(0, 'low');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  harness.setSelect(1, 'group');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  harness.setSelect(2, 'E');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(harness.byClass('ypm-reply-incomplete'), undefined);
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['low', 'group', 'E'],
  );

  harness.setDraft('   ');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.ok(harness.byClass('ypm-reply-incomplete'));
});

test('generation runs only after the click and sends one normalized request', async () => {
  const calls = [];
  const harness = boot({
    execute: async (...args) => {
      calls.push(args);
      return successResponse();
    },
  });
  openPanel(harness);
  harness.chooseAll({ effort: 'high', occasion: 'private', target: 'C' });
  const draft = '  王哥，\r\n你抽空把报表整理一下。  ';
  harness.setDraft(draft);
  assert.equal(calls.length, 0, 'selecting options or typing must not call the host');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);

  const pending = harness.clickByClass('ypm-reply-submit');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 3);
  assert.equal(calls[0][0], 'session-a');
  assert.deepEqual(Array.from(calls[0][2]), []);
  assert.match(calls[0][1], /^\/ypm-reply /u);
  const payload = JSON.parse(calls[0][1].slice('/ypm-reply '.length));
  assert.deepEqual(payload, {
    effort: 'high',
    occasion: 'private',
    target: 'C',
    text: '王哥，\n你抽空把报表整理一下。',
  });

  await pending;
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-result-text').props.children), SUCCESS_REPLY);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['', '', ''],
    'each reply needs fresh active choices',
  );
  assert.equal(harness.findAllByTag('textarea')[0].props.value, draft, 'the user wording stays in place');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.equal(harness.byClass('ypm-reply-incomplete'), undefined, 'a successful result is not called incomplete');
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-copy-note').props.children),
    '本次选择：high · 私聊 · C · 拖一下',
  );
  assert.equal(calls.length, 1);
});

test('a pending request locks the controls and ignores a second click', async () => {
  let finish;
  let calls = 0;
  const harness = boot({
    execute: () => {
      calls += 1;
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  readyToSubmit(harness);
  const pending = harness.clickByClass('ypm-reply-submit');
  assert.equal(calls, 1);
  harness.render();
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.equal(normalizeText(harness.byClass('ypm-reply-submit').props.children), '生成中…');
  assert.ok(harness.findAllByTag('select').every((select) => select.props.disabled === true));
  assert.equal(harness.findAllByTag('textarea')[0].props.disabled, true);

  const secondClick = harness.clickByClass('ypm-reply-submit');
  assert.equal(calls, 1);
  assert.equal(await secondClick, undefined);

  finish(successResponse());
  await pending;
  harness.render();
  assert.ok(harness.byClass('ypm-reply-result-text'));
  assert.equal(harness.findAllByTag('textarea')[0].props.disabled, false);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.equal(calls, 1);
});

test('cancel stops waiting, stays locked until the old request settles, then allows a fresh request', async () => {
  let releaseFirst;
  let calls = 0;
  const harness = boot({
    execute: () => {
      calls += 1;
      if (calls === 1) return new Promise((resolve) => { releaseFirst = resolve; });
      return Promise.resolve(successResponse());
    },
  });
  readyToSubmit(harness);
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(typeof releaseFirst, 'function');
  assert.ok(harness.byClass('ypm-reply-cancel'));
  assert.equal(normalizeText(harness.byClass('ypm-reply-cancel').props.children), '取消等待');

  harness.clickByClass('ypm-reply-cancel');
  harness.render();
  assert.equal(harness.byClass('ypm-reply-cancel'), undefined);
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  const notice = harness.byClass('ypm-reply-notice');
  assert.match(normalizeText(notice.props.children), /已取消等待/u);
  assert.equal(notice.props.role, 'status');
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
  assert.equal(harness.findAllByTag('select')[0].props.disabled, true, 'still one request in flight');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.equal(await harness.clickByClass('ypm-reply-submit'), undefined);
  assert.equal(calls, 1, 'a second request cannot overlap the cancelled one');

  releaseFirst(successResponse());
  await pending;
  harness.render();
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined, 'the late reply is ignored');
  const settledNotice = normalizeText(harness.byClass('ypm-reply-notice').props.children);
  assert.equal(settledNotice, '已取消等待；旧请求的结果已被忽略。可以重新选择并生成。');
  assert.doesNotMatch(settledNotice, /强制解锁|结束后解锁/u);
  assert.equal(harness.findAllByTag('select')[0].props.disabled, false);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);

  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(calls, 2);
  assert.ok(harness.byClass('ypm-reply-result-text'));
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
});

test('a cancelled request that rejects becomes a settled notice instead of an error', async () => {
  let rejectFirst;
  const harness = boot({
    execute: () => new Promise((resolve, reject) => { rejectFirst = reject; }),
  });
  readyToSubmit(harness);
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();
  harness.clickByClass('ypm-reply-cancel');
  harness.render();

  rejectFirst(new Error('late failure'));
  await pending;
  harness.render();

  const notice = normalizeText(harness.byClass('ypm-reply-notice').props.children);
  assert.equal(notice, '已取消等待；旧请求的结果已被忽略。可以重新选择并生成。');
  assert.doesNotMatch(notice, /强制解锁|结束后解锁/u);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
  assert.equal(harness.findAllByTag('select')[0].props.disabled, false);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
});

test('force unlock recovers a stuck request and an old reply cannot unlock the new one', async () => {
  let releaseFirst;
  let releaseSecond;
  let calls = 0;
  const harness = boot({
    execute: () => {
      calls += 1;
      return new Promise((resolve) => {
        if (calls === 1) releaseFirst = resolve;
        else releaseSecond = resolve;
      });
    },
  });
  readyToSubmit(harness);
  const first = harness.clickByClass('ypm-reply-submit');
  harness.render();

  harness.clickByClass('ypm-reply-cancel');
  harness.render();
  assert.ok(harness.byClass('ypm-reply-force'));
  assert.equal(harness.byClass('ypm-reply-cancel'), undefined);
  harness.clickByClass('ypm-reply-force');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');
  assert.match(normalizeText(harness.byClass('ypm-reply-notice').props.children), /已取消等待/u);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  harness.clickByClass('ypm-reply-force');
  harness.render();
  assert.match(normalizeText(harness.byClass('ypm-reply-notice').props.children), /已强制解锁/u);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);

  const second = harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(calls, 2);
  assert.equal(normalizeText(harness.byClass('ypm-reply-submit').props.children), '生成中…');

  releaseFirst(successResponse('【可发】\n旧请求的结果。'));
  await first;
  harness.render();
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-submit').props.children),
    '生成中…',
    'the old request must not unlock the new one',
  );

  releaseSecond(successResponse());
  await second;
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-result-text').props.children), SUCCESS_REPLY);
  assert.equal(harness.findAllByTag('textarea')[0].props.disabled, false);
});

test('a rapid second click at the cancel position only arms force unlock and leaves the form locked', async () => {
  let releaseOld;
  const harness = boot({
    execute: () => new Promise((resolve) => { releaseOld = resolve; }),
  });
  readyToSubmit(harness);
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();

  harness.clickByClass('ypm-reply-cancel');
  harness.render();
  // The second click of a double click hits the control now at the same position.
  harness.clickByClass('ypm-reply-force');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');
  assert.match(normalizeText(harness.byClass('ypm-reply-notice').props.children), /已取消等待/u);
  assert.equal(harness.findAllByTag('select')[0].props.disabled, true);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);

  releaseOld(successResponse('【可发】\n旧请求迟到的结果。'));
  await pending;
  harness.render();
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  assert.match(normalizeText(harness.byClass('ypm-reply-notice').props.children), /旧请求的结果已被忽略/u);
  assert.equal(harness.byClass('ypm-reply-force'), undefined);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
});

test('closing and reopening through the launcher disarms force unlock', async () => {
  let releaseOld;
  const harness = boot({
    execute: () => new Promise((resolve) => { releaseOld = resolve; }),
  });
  readyToSubmit(harness);
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();

  harness.clickByClass('ypm-reply-cancel');
  harness.render();
  harness.clickByClass('ypm-reply-force');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');

  harness.clickByClass('ypm-reply-launcher');
  harness.render();
  assert.equal(harness.byClass('ypm-reply-panel'), undefined);
  harness.clickByClass('ypm-reply-launcher');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '强制解锁');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);

  harness.clickByClass('ypm-reply-force');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  releaseOld(successResponse('【可发】\n旧请求迟到的结果。'));
  await pending;
  harness.render();
});

test('a double click or key repeat cannot complete force unlock', async () => {
  let releaseOld;
  const harness = boot({
    execute: () => new Promise((resolve) => { releaseOld = resolve; }),
  });
  readyToSubmit(harness);
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();

  harness.clickByClass('ypm-reply-cancel');
  harness.render();

  // Holding Enter from the cancel button must not arm the new control.
  let prevented = 0;
  harness.byClass('ypm-reply-force').props.onKeyDown?.({
    key: 'Enter',
    repeat: true,
    preventDefault() { prevented += 1; },
  });
  assert.equal(prevented, 1);
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '强制解锁');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);

  harness.clickByClass('ypm-reply-force', { detail: 1 });
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');

  // The second click of the same double click arrives with detail=2.
  harness.clickByClass('ypm-reply-force', { detail: 2 });
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);

  // Key repeat on the confirmation step must not synthesize a confirm click.
  let confirmPrevented = 0;
  harness.byClass('ypm-reply-force').props.onKeyDown?.({
    key: 'Enter',
    repeat: true,
    preventDefault() { confirmPrevented += 1; },
  });
  assert.equal(confirmPrevented, 1);
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);

  // A separate deliberate activation still confirms.
  harness.clickByClass('ypm-reply-force', { detail: 1 });
  harness.render();
  assert.match(normalizeText(harness.byClass('ypm-reply-notice').props.children), /已强制解锁/u);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);

  releaseOld(successResponse('【可发】\n旧请求迟到的结果。'));
  await pending;
  harness.render();
});

test('StrictMode effect replay keeps the mounted lifecycle usable', async () => {
  const harness = boot();
  harness.replayEffectsLikeStrictMode();
  readyToSubmit(harness);
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();
  await pending;
  harness.render();
  assert.ok(harness.byClass('ypm-reply-result-text'));
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
  assert.equal(harness.findAllByTag('textarea')[0].props.disabled, false);
});

test('finishing a request restores focus from the page body without stealing a host control focus', async () => {
  let releaseOutside;
  const harness = readyToSubmit(boot({
    execute: () => new Promise((resolve) => { releaseOutside = resolve; }),
  }));
  const first = harness.clickByClass('ypm-reply-submit');
  harness.render();
  const outside = { name: 'DSH input' };
  harness.document.activeElement = outside;
  releaseOutside(successResponse());
  await first;
  harness.render();
  assert.equal(harness.document.activeElement, outside, 'must not steal focus from a host control');

  let releaseBody;
  const bodyHarness = readyToSubmit(boot({
    execute: () => new Promise((resolve) => { releaseBody = resolve; }),
  }));
  const second = bodyHarness.clickByClass('ypm-reply-submit');
  bodyHarness.render();
  bodyHarness.document.activeElement = bodyHarness.document.body;
  releaseBody(successResponse());
  await second;
  bodyHarness.render();
  assert.equal(bodyHarness.document.activeElement, bodyHarness.byClass('ypm-reply-panel'));
});

test('host, transport, and malformed-result failures keep the form usable', async () => {
  const cases = [
    {
      name: 'command result error',
      execute: async () => ({
        ok: true,
        value: { commandId: 'cmd-1', result: { kind: 'error', text: '没有可用的模型凭据' } },
      }),
      expected: '没有可用的模型凭据',
    },
    {
      name: 'remote error object',
      execute: async () => ({ ok: false, error: { code: 'FORBIDDEN', message: '这个会话不能调用该命令' } }),
      expected: '这个会话不能调用该命令',
    },
    {
      name: 'remote error string',
      execute: async () => ({ ok: false, error: '命令在当前会话不可用' }),
      expected: '命令在当前会话不可用',
    },
    {
      name: 'remote error code only',
      execute: async () => ({ ok: false, error: { code: 'FORBIDDEN' } }),
      expected: 'FORBIDDEN',
    },
    {
      name: 'remote error blank message falls back to code',
      execute: async () => ({ ok: false, error: { message: '  ', code: 'FORBIDDEN' } }),
      expected: '请求失败：FORBIDDEN',
    },
    {
      name: 'remote error non-text message falls back to code',
      execute: async () => ({ ok: false, error: { message: {}, code: 'BAD_SHAPE' } }),
      expected: '请求失败：BAD_SHAPE',
    },
    {
      name: 'missing response',
      execute: async () => undefined,
      expected: 'DSH 没有返回可用的命令结果，请重试。',
    },
    {
      name: 'thrown transport failure',
      execute: async () => { throw new Error('连接中断'); },
      expected: '请求失败：连接中断',
    },
    {
      name: 'thrown object without a message',
      execute: async () => { throw { code: 'NO_MESSAGE' }; },
      expected: '请求失败：NO_MESSAGE',
    },
    {
      name: 'thrown object without a usable reason',
      execute: async () => { throw {}; },
      expected: '请求失败，请重试。',
    },
    {
      name: 'empty success text',
      execute: async () => successResponse(' \n '),
      expected: '模型没有返回可用回函，请重试。',
    },
    {
      name: 'unknown command result kind',
      execute: async () => ({ ok: true, value: { commandId: 'x', result: { kind: 'cancelled', text: '' } } }),
      expected: 'DSH 没有返回可用的命令结果，请重试。',
    },
  ];
  for (const item of cases) {
    const harness = readyToSubmit(boot({ execute: item.execute }));
    const pending = harness.clickByClass('ypm-reply-submit');
    await pending;
    harness.render();
    const alert = harness.byClass('ypm-reply-error');
    assert.ok(alert, item.name);
    assert.equal(alert.props.role, 'alert', item.name);
    assert.match(normalizeText(alert.props.children), new RegExp(item.expected.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'), item.name);
    assert.equal(harness.byClass('ypm-reply-result'), undefined, item.name);
    assert.deepEqual(
      harness.findAllByTag('select').map((select) => select.props.value),
      ['high', 'private', 'C'],
      `${item.name}: choices stay available for a retry`,
    );
    assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false, `${item.name}: retry is possible`);
  }
});

test('request failure text truncates by code point without creating broken characters', async () => {
  const harness = readyToSubmit(boot({
    execute: async () => { throw new Error('😀'.repeat(300)); },
  }));
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  const text = normalizeText(harness.byClass('ypm-reply-error').props.children);
  assert.equal(text.includes('\uFFFD'), false);
  assert.equal([...text].filter((char) => char === '😀').length, 260);
  assert.ok(text.endsWith('…'));
});

test('request failure text stays complete when short enough and never keeps a lone surrogate', async () => {
  const complete = readyToSubmit(boot({
    execute: async () => { throw new Error('😀'.repeat(150)); },
  }));
  await complete.clickByClass('ypm-reply-submit');
  complete.render();
  const completeText = normalizeText(complete.byClass('ypm-reply-error').props.children);
  assert.equal([...completeText].filter((char) => char === '😀').length, 150);
  assert.equal(completeText.endsWith('…'), false);

  const split = readyToSubmit(boot({
    execute: async () => { throw new Error(`a${' '.repeat(518)}😀`); },
  }));
  await split.clickByClass('ypm-reply-submit');
  split.render();
  const splitText = normalizeText(split.byClass('ypm-reply-error').props.children);
  assert.equal(splitText.isWellFormed(), true);
  assert.ok(splitText.endsWith('a…'));
});

test('editing wording clears an old reply and an expired selection is not shown', async () => {
  const harness = readyToSubmit(boot());
  const pending = harness.clickByClass('ypm-reply-submit');
  await pending;
  harness.render();
  assert.ok(harness.byClass('ypm-reply-result-text'));
  assert.ok(harness.byClass('ypm-reply-copy-note'));

  harness.setDraft('换一段原话。');
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  assert.equal(harness.byClass('ypm-reply-copy-note'), undefined);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true, 'old choices were already consumed');
});

test('a reply can be copied through the Clipboard API or its selection fallback', async () => {
  const harness = readyToSubmit(boot());
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-copy').props.children), '复制回复');
  await harness.clickByClass('ypm-reply-copy');
  harness.render();
  assert.deepEqual(harness.copied, [SUCCESS_REPLY]);
  assert.equal(normalizeText(harness.byClass('ypm-reply-copy').props.children), '已复制');
  assert.equal(harness.execCalls.length, 0);
  assert.equal(harness.bodyChildren.length, 0);

  const fallback = readyToSubmit(boot({
    clipboardWrite: async () => { throw new Error('denied by browser'); },
  }));
  const fallbackAreas = trackBodyAppends(fallback);
  const previousFocus = {
    focused: 0,
    focus() { this.focused += 1; fallback.document.activeElement = this; },
  };
  await fallback.clickByClass('ypm-reply-submit');
  fallback.render();
  fallback.document.activeElement = previousFocus;
  await fallback.clickByClass('ypm-reply-copy');
  fallback.render();
  assert.deepEqual(fallback.copied, []);
  assert.deepEqual(fallback.execCalls, ['copy']);
  assert.equal(fallbackAreas.length, 1);
  assert.equal(fallbackAreas[0].value, SUCCESS_REPLY);
  assert.equal(fallbackAreas[0].removed, true);
  assert.equal(fallbackAreas[0].focusCalls, 1);
  assert.equal(fallbackAreas[0].selectCalls, 1);
  assert.equal(previousFocus.focused, 1, 'the previous focus is restored after copying');
  assert.equal(fallback.document.activeElement, previousFocus);
  assert.equal(fallback.bodyChildren.length, 0, 'the hidden textarea is detached after copying');
  assert.equal(normalizeText(fallback.byClass('ypm-reply-copy').props.children), '已复制');
  assert.equal(fallback.byClass('failed'), undefined);

  const noClipboard = readyToSubmit(boot({ clipboard: false }));
  const noClipboardAreas = trackBodyAppends(noClipboard);
  await noClipboard.clickByClass('ypm-reply-submit');
  noClipboard.render();
  await noClipboard.clickByClass('ypm-reply-copy');
  noClipboard.render();
  assert.deepEqual(noClipboard.copied, []);
  assert.deepEqual(noClipboard.execCalls, ['copy']);
  assert.equal(noClipboardAreas.length, 1);
  assert.equal(noClipboardAreas[0].removed, true);
  assert.equal(normalizeText(noClipboard.byClass('ypm-reply-copy').props.children), '已复制');

  const failed = readyToSubmit(boot({
    clipboardWrite: async () => { throw new Error('denied by browser'); },
  }));
  failed.setCopyByExec(false);
  await failed.clickByClass('ypm-reply-submit');
  failed.render();
  await failed.clickByClass('ypm-reply-copy');
  failed.render();
  assert.deepEqual(failed.copied, []);
  assert.equal(failed.bodyChildren.length, 0, 'the hidden textarea is detached after a failed copy too');
  assert.equal(normalizeText(failed.byClass('ypm-reply-copy').props.children), '复制回复');
  assert.equal(
    normalizeText(failed.byClass('failed').props.children),
    '复制失败，请选中结果文字后手动复制。',
  );
  assert.ok(failed.byClass('failed'));
});

test('Escape closes the dialog without submitting and reopening keeps the draft', () => {
  const harness = readyToSubmit(boot());
  const [keydown] = [...harness.listeners.get('keydown')];
  assert.equal(typeof keydown, 'function');
  keydown({ key: 'Escape', isComposing: true, target: harness.byClass('ypm-reply-textarea') });
  keydown({ key: 'Escape', keyCode: 229, target: harness.byClass('ypm-reply-textarea') });
  harness.render();
  assert.ok(harness.byClass('ypm-reply-panel'), 'an IME candidate Escape must not close the dialog');
  keydown({ key: 'Escape', target: harness.byClass('ypm-reply-textarea') });
  harness.render();
  assert.equal(harness.byClass('ypm-reply-panel'), undefined);
  assert.equal(harness.listeners.get('keydown')?.size ?? 0, 0);
  assert.equal(harness.byClass('ypm-reply-launcher').props['aria-expanded'], 'false');

  openPanel(harness);
  assert.ok(harness.byClass('ypm-reply-panel'));
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '王哥，你抽空把报表整理一下，明早给我。');
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['high', 'private', 'C'],
  );
});

test('Escape is ignored for default-prevented keys and focus outside the dialog', () => {
  const harness = readyToSubmit(boot());
  let [keydown] = [...harness.listeners.get('keydown')];
  keydown({
    key: 'Escape',
    target: harness.byClass('ypm-reply-textarea'),
    defaultPrevented: true,
  });
  harness.render();
  assert.ok(harness.byClass('ypm-reply-panel'), 'a key already handled elsewhere must not close it');

  keydown({ key: 'Escape', target: harness.byClass('ypm-reply-launcher') });
  harness.render();
  assert.ok(harness.byClass('ypm-reply-panel'), 'a host control outside the dialog must not close it');

  keydown({ key: 'Escape', target: harness.byClass('ypm-reply-textarea') });
  harness.render();
  assert.equal(harness.byClass('ypm-reply-panel'), undefined);

  openPanel(harness);
  [keydown] = [...harness.listeners.get('keydown')];
  keydown({ key: 'Escape', target: harness.document.body });
  harness.render();
  assert.equal(harness.byClass('ypm-reply-panel'), undefined);
});

test('switching the slot session remounts and drops the previous session state', async () => {
  const harness = readyToSubmit(boot());
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.ok(harness.byClass('ypm-reply-result-text'));
  assert.equal(harness.findAllByTag('textarea')[0].props.value.length > 0, true);

  harness.render({ sessionId: 'session-b', language: 'zh' });
  assert.equal(harness.byClass('ypm-reply-panel'), undefined);
  openPanel(harness);
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '');
  assert.deepEqual(harness.findAllByTag('select').map((select) => select.props.value), ['', '', '']);
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
});

test('a late reply after switching sessions is ignored by the retired instance', async () => {
  let resolveRequest;
  const harness = readyToSubmit(boot({
    execute: () => new Promise((resolve) => { resolveRequest = resolve; }),
  }));
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();
  harness.render({ sessionId: 'session-b', language: 'zh' });
  resolveRequest(successResponse());
  await pending;
  harness.render();
  assert.equal(harness.retiredStateWrites, 0, 'the unmounted instance must not accept the late result');
  openPanel(harness);
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
});

test('character counting is by Unicode code point, not UTF-16 code unit', () => {
  const harness = boot();
  openPanel(harness);
  harness.chooseAll({ effort: 'low', occasion: 'group', target: 'A' });
  harness.setDraft('😀'.repeat(20_000));
  assert.equal(normalizeText(harness.byClass('ypm-reply-count').props.children), '20000 / 20000');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(harness.byClass('over'), undefined);

  harness.setDraft('😀'.repeat(20_001));
  assert.equal(normalizeText(harness.byClass('ypm-reply-count').props.children), '20001 / 20000');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.ok(harness.byClass('over'));
  assert.match(normalizeText(harness.byClass('ypm-reply-incomplete').props.children), /20000/u);

  harness.setDraft('😀'.repeat(30_000));
  assert.equal(normalizeText(harness.byClass('ypm-reply-count').props.children), '20001 / 20000');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
});

test('an overlong draft shows only the length notice while selections are incomplete', () => {
  const harness = boot();
  openPanel(harness);
  harness.setDraft('字'.repeat(20_001));
  const notice = harness.byClass('ypm-reply-incomplete');
  assert.ok(notice);
  assert.match(normalizeText(notice.props.children), /20000/u);
  assert.doesNotMatch(normalizeText(notice.props.children), /请先亲自选好/u);
});

test('the browser input cap stays in sync with the host contract', () => {
  const harness = boot();
  const match = /const MAX_INPUT_CHARS = (\d+);/u.exec(harness.sources);
  assert.ok(match, 'MAX_INPUT_CHARS literal not found in client.js');
  assert.equal(Number(match[1]), MAX_INPUT_CHARS);
});

test('the rendered choice values stay in sync with the host contract', () => {
  const harness = boot();
  openPanel(harness);
  const selects = harness.findAllByTag('select');
  const contractOptions = [EFFORT_OPTIONS, OCCASION_OPTIONS, TARGET_OPTIONS];
  for (let index = 0; index < contractOptions.length; index += 1) {
    assert.deepEqual(
      optionsOf(selects[index]).slice(1).map(option => option.value),
      contractOptions[index].map(option => option.value),
    );
  }
});

test('every dynamically keyed option label resolves in both languages', () => {
  const expectedKeys = [
    ['effortLow', 'effortHigh'],
    ['occasionGroup', 'occasionPrivate'],
    ['targetA', 'targetB', 'targetC', 'targetD', 'targetE'],
  ];
  for (const language of ['zh', 'en']) {
    const harness = boot({}, { language });
    const dict = harness.locale.dict[language];
    openPanel(harness);
    const selects = harness.findAllByTag('select');
    for (let index = 0; index < expectedKeys.length; index += 1) {
      assert.deepEqual(
        optionsOf(selects[index]).slice(1).map(option => option.text),
        expectedKeys[index].map(key => dict[key]),
        `${language} select ${index} must show resolved labels, not raw dictionary keys`,
      );
    }
  }
});

test('a late clipboard completion cannot mark a newer reply as copied', async () => {
  let releaseWrite;
  const harness = readyToSubmit(boot({
    clipboardWrite: () => new Promise((resolve) => { releaseWrite = resolve; }),
  }));
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  const pendingCopy = harness.clickByClass('ypm-reply-copy');
  assert.equal(typeof releaseWrite, 'function');
  harness.setDraft('换一段原话。');
  releaseWrite();
  await pendingCopy;
  harness.render();
  harness.chooseAll({ effort: 'high', occasion: 'private', target: 'C' });
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-copy').props.children), '复制回复');
});

test('a request started inside the dialog restores focus to the dialog when it settles', async () => {
  const harness = readyToSubmit(boot());
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();
  // The harness rebuilds host objects on every render, unlike the DOM. Returning the
  // current dialog from this getter models activeElement still pointing into it.
  let focusedInside = null;
  Object.defineProperty(harness.document, 'activeElement', {
    configurable: true,
    get() { return focusedInside ?? harness.byClass('ypm-reply-panel'); },
    set(value) { focusedInside = value; },
  });
  await pending;
  harness.render();
  const panel = harness.byClass('ypm-reply-panel');
  assert.ok(panel);
  assert.equal(panel.focusCalls, 1);
});

test('English strings are used when the supplied translator is English', () => {
  const harness = boot({}, { language: 'en' });
  assert.equal(normalizeText(harness.byClass('ypm-reply-launcher').props.children[1].props.children), "Hacker's Reply");
  openPanel(harness);
  assert.equal(normalizeText(harness.byClass('ypm-reply-title').props.children), "Hacker's Reply");
  assert.equal(normalizeText(harness.byClass('ypm-reply-submit').props.children), 'Generate reply');
  const selects = harness.findAllByTag('select');
  assert.deepEqual(optionsOf(selects[0]).map((option) => option.value), ['', 'low', 'high']);
  assert.equal(optionsOf(selects[0])[0].text, 'Choose one (low / high)');
  assert.equal(optionsOf(selects[2])[0].text, 'Choose one (A–E)');
});

test('closing through the launcher restores focus to its trigger', () => {
  const harness = openPanel(boot());
  const trigger = harness.byClass('ypm-reply-launcher');
  const panel = harness.byClass('ypm-reply-panel');
  panel.focus();
  assert.equal(harness.document.activeElement, panel);

  harness.clickByClass('ypm-reply-launcher');
  harness.render();
  assert.equal(harness.byClass('ypm-reply-panel'), undefined);
  assert.equal(trigger.focusCalls, 1, 'the launcher receives focus when it closes the dialog');
});

test('clipboard fallback restores the focus that is current when the fallback starts', async () => {
  let rejectClipboard;
  const harness = readyToSubmit(boot({
    clipboardWrite: () => new Promise((_, reject) => {
      rejectClipboard = () => reject(new Error('denied after the focus moved'));
    }),
  }));
  const areas = trackBodyAppends(harness);
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  const movedFocus = {
    name: 'host input focused during clipboard attempt',
    focused: 0,
    focus() {
      this.focused += 1;
      harness.document.activeElement = this;
    },
  };
  const copying = harness.clickByClass('ypm-reply-copy');
  assert.equal(typeof rejectClipboard, 'function');
  harness.document.activeElement = movedFocus;
  rejectClipboard();
  await copying;
  harness.render();
  assert.equal(areas.length, 1);
  assert.equal(areas[0].focusCalls, 1);
  assert.equal(movedFocus.focused, 1);
  assert.equal(harness.document.activeElement, movedFocus);
});
