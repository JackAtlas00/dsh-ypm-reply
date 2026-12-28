import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  EFFORT_OPTIONS,
  MAX_INPUT_CHARS,
  OCCASION_OPTIONS,
  TARGET_OPTIONS,
} from '../lib/contract.js';
import {
  ALLOWED_OCR_MEDIA_TYPES,
  MAX_OCR_IMAGE_BYTES,
} from '../lib/ocr.js';
import {
  createClientHarness,
  sessionState,
  SUCCESS_REPLY,
  TestFile,
} from './helpers/client-harness.js';

const LUCIDE_FEATHER_PATHS = [
  'M14.086 18.412A2 2 0 0 1 12.67 19H5v-7.672a2 2 0 0 1 .586-1.414L11.75 3.75a6 6 0 1 1 8.49 8.49z',
  'M16 8 2 22',
  'M17.488 15H9',
];

function boot(options = {}, props = {}) {
  const harness = createClientHarness(options);
  harness.render({ sessionId: 'session-a', language: 'zh', ...props });
  return harness;
}

function successResponse(text = SUCCESS_REPLY) {
  return {
    ok: true,
    value: { commandId: 'cmd-1', result: { kind: 'success', text } },
  };
}

function readyToSubmit(harness, draft = '王哥，你抽空把报表整理一下，明早给我。') {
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

test('client registers sidebar navigation, fullscreen main view, and idempotent style', () => {
  const harness = boot();

  assert.deepEqual(Array.from(harness.moduleExports.inject), [
    'slots',
    'locale',
    'layout',
    'remote',
    'remote:commands',
  ]);
  assert.equal(typeof harness.moduleExports.apply, 'function');
  assert.equal(harness.registered.length, 2);

  const sidebar = harness.getSlot('sidebar.panellist');
  assert.ok(sidebar);
  assert.equal(sidebar.definition.id, 'ypm-reply');
  assert.equal(sidebar.definition.order, 20);
  assert.equal(sidebar.definition.locale, 'dsh-ypm-reply');
  assert.equal(typeof sidebar.definition.label, 'function');
  assert.equal(sidebar.definition.label(), '哈克回函');
  assert.equal(typeof sidebar.component, 'function');

  harness.render({ language: 'en' });
  assert.equal(sidebar.definition.label(), "Hacker's Reply");

  const main = harness.getSlot('main');
  assert.ok(main);
  assert.equal(main.definition.key, 'ypm-reply');
  assert.equal(main.definition.locale, 'dsh-ypm-reply');
  assert.equal(typeof main.component, 'function');

  assert.equal(harness.locale.ns, 'dsh-ypm-reply');
  assert.equal(harness.headChildren.length, 1);
  const style = harness.headChildren[0];
  assert.equal(style.tag, 'style');
  assert.equal(style.attrs['data-ypm-reply'], 'style');
  assert.match(style.textContent, /\.ypm-reply-page\s*\{/u);
  assert.match(style.textContent, /\.ypm-reply-workspace\s*\{/u);
  assert.match(style.textContent, /@media\s*\(max-width:\s*860px\)/u);
  assert.doesNotMatch(style.textContent, /position:\s*fixed/u);
  assert.deepEqual(
    harness.effectCleanups.map((entry) => entry.label),
    [
      'ypm-reply: dictionaries',
      'ypm-reply: styles',
      'ypm-reply: sidebar entry',
      'ypm-reply: reply page',
    ],
  );

  // Applying a second time while the style tag exists refreshes its text and
  // must not duplicate <style>.
  style.textContent = '/* stale */';
  harness.moduleExports.apply(harness.context);
  assert.equal(harness.headChildren.length, 1);
  assert.equal(harness.headChildren[0], style);
  assert.match(style.textContent, /\.ypm-reply-page\s*\{/u);

  // Two registrations share ownership: the old cleanup must not remove the
  // style still owned by the newer registration, and each cleanup is idempotent.
  const styleCleanups = harness.effectCleanups
    .filter((entry) => entry.label === 'ypm-reply: styles')
    .map((entry) => entry.cleanup);
  assert.equal(styleCleanups.length, 2);
  styleCleanups[0]();
  assert.equal(harness.headChildren.length, 1);
  assert.equal(harness.headChildren[0], style);
  styleCleanups[0]();
  assert.equal(harness.headChildren.length, 1);
  styleCleanups[1]();
  assert.equal(harness.headChildren.length, 0);
});

test('sidebar icon returns a pure Lucide feather <svg> element directly without wrapper', () => {
  const harness = boot();
  const inactiveSvg = harness.renderSidebarIcon({ size: 16, active: false });
  assert.equal(inactiveSvg.__kind, 'element');
  assert.equal(inactiveSvg.type, 'svg', 'sidebar icon must return <svg> directly without span/div wrapper');
  assert.equal(inactiveSvg.props.width, 16);
  assert.equal(inactiveSvg.props.height, 16);
  assert.equal(inactiveSvg.props.viewBox, '0 0 24 24');
  assert.equal(inactiveSvg.props.stroke, 'currentColor');
  assert.deepEqual(
    inactiveSvg.props.children.map((child) => child.props.d),
    LUCIDE_FEATHER_PATHS,
  );

  const activeSvg = harness.renderSidebarIcon({ size: 20, active: true });
  assert.equal(activeSvg.type, 'svg');
  assert.equal(activeSvg.props.width, 20);
  assert.equal(activeSvg.props.height, 20);
  assert.ok(activeSvg.props.strokeWidth > inactiveSvg.props.strokeWidth);

  // The fullscreen header title icon also uses the Lucide feather <svg>.
  const svgs = harness.findAllByTag('svg');
  assert.equal(svgs.length, 1);
  assert.deepEqual(
    svgs[0].props.children.map((child) => child.props.d),
    LUCIDE_FEATHER_PATHS,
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

test('fullscreen page mounts directly with first-item dropdown defaults and back button', () => {
  const harness = boot();
  const page = harness.byClass('ypm-reply-page');
  assert.ok(page);
  assert.equal(page.tag, 'main');
  assert.equal(page.props['data-ypm-reply'], 'page');
  assert.equal(page.props.tabIndex, -1);

  const selects = harness.findAllByTag('select');
  assert.equal(selects.length, 3);
  const expectedValues = [
    ['low', 'high'],
    ['group', 'private'],
    ['A', 'B', 'C', 'D', 'E'],
  ];
  const expectedDefaults = ['low', 'group', 'A'];
  selects.forEach((select, index) => {
    assert.equal(select.props.value, expectedDefaults[index], `select ${index} must default to first option`);
    assert.equal(select.props['aria-required'], 'true');
    assert.equal(Boolean(select.props.disabled), false);
    const options = optionsOf(select);
    assert.deepEqual(options.map((option) => option.value), expectedValues[index]);
    assert.ok(options.every((option) => option.disabled === false), 'no blank disabled placeholder option');
  });

  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true, 'empty wording still blocks submit');
  assert.equal(normalizeText(harness.byClass('ypm-reply-submit').props.children), '生成回函');
  assert.equal(normalizeText(harness.byClass('ypm-reply-incomplete').props.children), '请先填写对方原话，再点击「生成回函」。');
  assert.ok(harness.byClass('ypm-reply-empty'));

  // Clicking "返回对话" calls ctx.layout.selectPanel(null).
  const backButton = harness.byClass('ypm-reply-back');
  assert.ok(backButton);
  assert.equal(normalizeText(backButton.props.children), '返回对话');
  harness.clickByClass('ypm-reply-back');
  assert.deepEqual(harness.selectPanelCalls, [null]);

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

test('entering non-empty wording enables immediate submission with default first options', async () => {
  const calls = [];
  const harness = boot({
    execute: async (...args) => {
      calls.push(args);
      return successResponse();
    },
  });
  harness.setDraft('  王哥，你抽空把报表整理一下。  ');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(harness.byClass('ypm-reply-incomplete'), undefined);

  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'session-a');
  const payload = JSON.parse(calls[0][1].slice('/ypm-reply '.length));
  assert.deepEqual(payload, {
    effort: 'low',
    occasion: 'group',
    target: 'A',
    text: '王哥，你抽空把报表整理一下。',
  });
  assert.equal(harness.fetchCalls.length, 0, 'active session must use session command, not HTTP fallback');

  harness.setDraft('   ');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.ok(harness.byClass('ypm-reply-incomplete'));
});

test('generation sends normalized choices and resets dropdowns to first items while keeping draft', async () => {
  const calls = [];
  const harness = boot({
    execute: async (...args) => {
      calls.push(args);
      return successResponse();
    },
  });
  harness.chooseAll({ effort: 'high', occasion: 'private', target: 'C' });
  const draft = '  王哥，\r\n你抽空把报表整理一下。  ';
  harness.setDraft(draft);
  assert.equal(calls.length, 0, 'selecting options or typing must not call the host');

  const pending = harness.clickByClass('ypm-reply-submit');
  assert.equal(calls.length, 1);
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
    ['low', 'group', 'A'],
    'dropdowns reset to first options after each successful generation',
  );
  assert.equal(harness.findAllByTag('textarea')[0].props.value, draft, 'the user wording stays in place');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-copy-note').props.children),
    '本次选择：high · 私聊 · C · 拖一下',
  );
  assert.equal(calls.length, 1);
});

test('re-entering the fullscreen page resets all three dropdowns to their first options', () => {
  const harness = boot();
  harness.chooseAll({ effort: 'high', occasion: 'private', target: 'E' });
  harness.setDraft('一些原话');
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['high', 'private', 'E'],
  );

  // Leave page (unmount) and re-enter (mount fresh).
  harness.unmount();
  harness.render();
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['low', 'group', 'A'],
  );
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '');
});

test('active session is selected from useSessions retainedBy.mainView > 0', async () => {
  const calls = [];
  const harness = boot(
    {
      execute: async (...args) => {
        calls.push(args);
        return successResponse();
      },
    },
    {
      sessions: {
        byId: {
          'bg-1': { id: 'bg-1', retainedBy: { mainView: 0 } },
          'active-2': { id: 'active-2', retainedBy: { mainView: 2 } },
          'bg-3': { id: 'bg-3', retainedBy: {} },
        },
      },
    },
  );
  harness.setDraft('明早给我一版方案');
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'active-2');
  assert.equal(harness.fetchCalls.length, 0);
});

test('when no session is active, generation falls back to relative HTTP route ypm-reply-api/generate', async () => {
  const commandCalls = [];
  const httpCalls = [];
  const harness = boot(
    {
      execute: async (...args) => {
        commandCalls.push(args);
        return successResponse();
      },
      fetch: async (url, init) => {
        httpCalls.push({ url, init });
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, text: SUCCESS_REPLY };
          },
        };
      },
    },
    { sessions: { byId: { 'idle-1': { id: 'idle-1', retainedBy: { mainView: 0 } } } } },
  );

  readyToSubmit(harness, '王哥，你抽空弄一下');
  await harness.clickByClass('ypm-reply-submit');
  harness.render();

  assert.equal(commandCalls.length, 0, 'must not call session command without an active session');
  assert.equal(httpCalls.length, 1);
  assert.equal(httpCalls[0].url, 'ypm-reply-api/generate', 'must use relative URL without leading slash');
  assert.equal(httpCalls[0].init.method, 'POST');
  assert.equal(httpCalls[0].init.headers['content-type'], 'application/json');
  assert.ok(httpCalls[0].init.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(httpCalls[0].init.body), {
    effort: 'high',
    occasion: 'private',
    target: 'C',
    text: '王哥，你抽空弄一下',
  });
  assert.equal(normalizeText(harness.byClass('ypm-reply-result-text').props.children), SUCCESS_REPLY);
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['low', 'group', 'A'],
  );
});

test('HTTP fallback surfaces safe host errors, handles non-JSON HTTP errors, and propagates cancel abort', async () => {
  const errHarness = boot(
    {
      fetch: async () => ({
        ok: false,
        status: 503,
        async json() {
          return { ok: false, error: '当前还没有可用模型，请先在 DSH 中配置或选择一个默认模型。' };
        },
      }),
    },
    { sessions: { byId: {} } },
  );
  readyToSubmit(errHarness);
  await errHarness.clickByClass('ypm-reply-submit');
  errHarness.render();
  const alert = errHarness.byClass('ypm-reply-error');
  assert.ok(alert);
  assert.match(normalizeText(alert.props.children), /当前还没有可用模型/u);
  assert.deepEqual(
    errHarness.findAllByTag('select').map((select) => select.props.value),
    ['high', 'private', 'C'],
    'failed request keeps choices for easy retry',
  );

  // Non-JSON 502 response falls back to HTTP status message.
  const badJsonHarness = boot(
    {
      fetch: async () => ({
        ok: false,
        status: 502,
        async json() {
          throw new SyntaxError('not json');
        },
      }),
    },
    { sessions: { byId: {} } },
  );
  readyToSubmit(badJsonHarness);
  await badJsonHarness.clickByClass('ypm-reply-submit');
  badJsonHarness.render();
  assert.match(normalizeText(badJsonHarness.byClass('ypm-reply-error').props.children), /HTTP 502/u);

  // Cancel aborts the HTTP fetch signal and settles cleanly.
  let capturedSignal;
  const abortHarness = boot(
    {
      fetch: (_url, init) => new Promise((_resolve, reject) => {
        capturedSignal = init.signal;
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    },
    { sessions: { byId: {} } },
  );
  readyToSubmit(abortHarness);
  const pending = abortHarness.clickByClass('ypm-reply-submit');
  abortHarness.render();
  assert.equal(capturedSignal.aborted, false);
  abortHarness.clickByClass('ypm-reply-cancel');
  assert.equal(capturedSignal.aborted, true, 'cancel must abort the in-flight HTTP request');
  await pending;
  abortHarness.render();
  assert.equal(
    normalizeText(abortHarness.byClass('ypm-reply-notice').props.children),
    '已取消等待；旧请求的结果已被忽略。可以重新选择并生成。',
  );
  assert.equal(abortHarness.byClass('ypm-reply-error'), undefined);
  assert.equal(abortHarness.byClass('ypm-reply-submit').props.disabled, false);
});

test('HTTP fallback maps an HTTP 200 with an invalid body to the generic request failure, not the command-result hint', async () => {
  const cases = [
    { language: 'zh', body: null, expected: '这次没生成成功\n请求失败，请重试。' },
    { language: 'zh', body: { ok: false }, expected: '这次没生成成功\n请求失败，请重试。' },
    { language: 'zh', body: 'not-an-object', expected: '这次没生成成功\n请求失败，请重试。' },
    { language: 'en', body: { ok: 'yes' }, expected: 'This reply was not generated\nThe request failed. Please try again.' },
  ];
  for (const entry of cases) {
    const harness = boot(
      {
        fetch: async () => ({
          ok: true,
          status: 200,
          async json() {
            return entry.body;
          },
        }),
      },
      { sessions: { byId: {} }, language: entry.language },
    );
    readyToSubmit(harness);
    await harness.clickByClass('ypm-reply-submit');
    harness.render();

    const alert = harness.byClass('ypm-reply-error');
    assert.ok(alert);
    assert.equal(alert.props.role, 'alert');
    const text = normalizeText(alert.props.children);
    assert.equal(text, entry.expected);
    assert.doesNotMatch(text, /DSH|ypm-reply|命令结果|command result|usable command/u);
    assert.equal(harness.byClass('ypm-reply-result'), undefined);
    assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false, 'the form stays usable for retry');
  }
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
  assert.equal(harness.byClass('ypm-reply-empty'), undefined, 'empty prompt hidden while generating');

  const secondClick = harness.clickByClass('ypm-reply-submit');
  assert.equal(calls, 1);
  assert.equal(await secondClick, undefined);

  finish(successResponse());
  await pending;
  harness.render();
  assert.ok(harness.byClass('ypm-reply-result-text'));
  assert.equal(harness.findAllByTag('textarea')[0].props.disabled, false);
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
    execute: () => new Promise((_resolve, reject) => { rejectFirst = reject; }),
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

  harness.clickByClass('ypm-reply-force', { detail: 2 });
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-force').props.children), '确认强制解锁');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);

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

test('finishing a request restores focus from body or inside page without stealing external host focus', async () => {
  let releaseOutside;
  const harness = readyToSubmit(boot({
    execute: () => new Promise((resolve) => { releaseOutside = resolve; }),
  }));
  const first = harness.clickByClass('ypm-reply-submit');
  harness.render();
  const outside = { name: 'DSH sidebar search' };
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
  assert.equal(bodyHarness.document.activeElement, bodyHarness.byClass('ypm-reply-page'));

  const insideHarness = readyToSubmit(boot());
  const third = insideHarness.clickByClass('ypm-reply-submit');
  insideHarness.render();
  let focusedInside = null;
  Object.defineProperty(insideHarness.document, 'activeElement', {
    configurable: true,
    get() { return focusedInside ?? insideHarness.byClass('ypm-reply-page'); },
    set(value) { focusedInside = value; },
  });
  await third;
  insideHarness.render();
  const insidePage = insideHarness.byClass('ypm-reply-page');
  assert.equal(insideHarness.document.activeElement, insidePage);
  assert.ok(insidePage.focusCalls >= 1, 'finishing with focus already inside keeps the reply page focused');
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
    await harness.clickByClass('ypm-reply-submit');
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

test('request failure text truncates by code point without creating broken surrogates', async () => {
  const harness = readyToSubmit(boot({
    execute: async () => { throw new Error('😀'.repeat(300)); },
  }));
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  const text = normalizeText(harness.byClass('ypm-reply-error').props.children);
  assert.equal(text.includes('\uFFFD'), false);
  assert.equal([...text].filter((char) => char === '😀').length, 260);
  assert.ok(text.endsWith('…'));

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

test('editing wording clears an old reply and choice note while keeping default selections ready', async () => {
  const harness = readyToSubmit(boot());
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.ok(harness.byClass('ypm-reply-result-text'));
  assert.ok(harness.byClass('ypm-reply-copy-note'));

  harness.setDraft('换一段原话。');
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  assert.equal(harness.byClass('ypm-reply-copy-note'), undefined);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['low', 'group', 'A'],
  );
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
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
  assert.equal(previousFocus.focused, 1);
  assert.equal(fallback.document.activeElement, previousFocus);
  assert.equal(fallback.bodyChildren.length, 0);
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
  assert.equal(failed.bodyChildren.length, 0);
  assert.equal(normalizeText(failed.byClass('ypm-reply-copy').props.children), '复制回复');
  assert.equal(
    normalizeText(failed.byClass('failed').props.children),
    '复制失败，请选中结果文字后手动复制。',
  );
});

test('a late reply or HTTP response after unmount is ignored and aborts cleanly', async () => {
  let resolveRequest;
  const harness = readyToSubmit(boot({
    execute: () => new Promise((resolve) => { resolveRequest = resolve; }),
  }));
  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();
  harness.unmount();
  resolveRequest(successResponse());
  await pending;
  assert.equal(harness.retiredStateWrites, 0, 'the unmounted instance must not write state');

  let httpSignal;
  const httpHarness = readyToSubmit(boot(
    {
      fetch: (_url, init) => new Promise((_resolve, reject) => {
        httpSignal = init.signal;
        init.signal.addEventListener('abort', () => reject(new Error('unmounted')));
      }),
    },
    { sessions: sessionState(null) },
  ));
  const httpPending = httpHarness.clickByClass('ypm-reply-submit');
  httpHarness.render();
  assert.equal(httpSignal.aborted, false);
  httpHarness.unmount();
  assert.equal(httpSignal.aborted, true, 'unmount must abort in-flight HTTP requests');
  await httpPending;
  assert.equal(httpHarness.retiredStateWrites, 0);
});

test('character counting is by Unicode code point, not UTF-16 code unit', () => {
  const harness = boot();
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

test('the browser input cap and rendered choice values stay in sync with the host contract', () => {
  const harness = boot();
  const match = /const MAX_INPUT_CHARS = (\d+);/u.exec(harness.sources);
  assert.ok(match, 'MAX_INPUT_CHARS literal not found in client.js');
  assert.equal(Number(match[1]), MAX_INPUT_CHARS);

  const selects = harness.findAllByTag('select');
  const contractOptions = [EFFORT_OPTIONS, OCCASION_OPTIONS, TARGET_OPTIONS];
  for (let index = 0; index < contractOptions.length; index += 1) {
    assert.deepEqual(
      optionsOf(selects[index]).map(option => option.value),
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
    const selects = harness.findAllByTag('select');
    for (let index = 0; index < expectedKeys.length; index += 1) {
      assert.deepEqual(
        optionsOf(selects[index]).map(option => option.text),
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
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(normalizeText(harness.byClass('ypm-reply-copy').props.children), '复制回复');
});

test('English strings are used when the supplied translator is English', () => {
  const harness = boot({}, { language: 'en' });
  assert.equal(normalizeText(harness.byClass('ypm-reply-title').props.children), "Hacker's Reply");
  assert.equal(normalizeText(harness.byClass('ypm-reply-back').props.children), 'Back to chat');
  assert.equal(normalizeText(harness.byClass('ypm-reply-submit').props.children), 'Generate reply');
  const selects = harness.findAllByTag('select');
  assert.deepEqual(optionsOf(selects[0]).map((option) => option.value), ['low', 'high']);
  assert.equal(optionsOf(selects[1])[0].text, 'Group chat');
  assert.equal(optionsOf(selects[2])[0].text, 'A · Point it out gently');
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

const TEST_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function fakeImageFile({
  bytes = TEST_PNG_BYTES,
  type = 'image/png',
  name = 'chat.png',
  size = bytes.byteLength,
} = {}) {
  const file = new TestFile([bytes], name, { type });
  if (size !== bytes.byteLength) {
    // Let pre-validation tests simulate an empty or oversized file without
    // allocating those bytes; the browser path itself never overrides size.
    Object.defineProperty(file, 'size', { value: size, configurable: true });
  }
  return file;
}

test('browser OCR size cap and media type whitelist stay in sync with lib/ocr.js', () => {
  const harness = boot();
  const maxMatch = /const MAX_OCR_IMAGE_BYTES = (\d+);/u.exec(harness.sources);
  assert.ok(maxMatch, 'MAX_OCR_IMAGE_BYTES literal not found in client.js');
  assert.equal(Number(maxMatch[1]), MAX_OCR_IMAGE_BYTES);

  const fileInput = harness.byClass('ypm-reply-file-input');
  assert.ok(fileInput);
  assert.equal(fileInput.props.type, 'file');
  assert.equal(fileInput.props.accept, ALLOWED_OCR_MEDIA_TYPES.join(','));
});

test('selecting an image uploads to relative ypm-reply-api/ocr, fills empty draft, shows vision notice, and never auto-generates', async () => {
  const commandCalls = [];
  const httpCalls = [];
  const harness = boot({
    execute: async (...args) => {
      commandCalls.push(args);
      return successResponse();
    },
    fetch: async (url, init) => {
      httpCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: '王总监：明早 9 点把报表发群里。', engine: 'vision' };
        },
      };
    },
  });

  // Upload button clicks hidden file input.
  const fileInput = harness.byClass('ypm-reply-file-input');
  harness.clickByClass('ypm-reply-upload-btn');
  assert.equal(fileInput.clickCalls, 1);

  const target = { files: [fakeImageFile()], value: 'C:\\fakepath\\chat.png' };
  await fileInput.props.onChange({ target });
  harness.render();

  assert.equal(target.value, '', 'file input value resets so the same file can be chosen again');
  assert.equal(commandCalls.length, 0, 'OCR must NEVER auto-trigger reply generation');
  assert.equal(httpCalls.length, 1);
  assert.equal(httpCalls[0].url, 'ypm-reply-api/ocr', 'must use relative URL without leading slash');
  assert.equal(httpCalls[0].init.method, 'POST');
  assert.equal(httpCalls[0].init.headers['content-type'], 'application/json');
  assert.ok(httpCalls[0].init.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(httpCalls[0].init.body), {
    dataBase64: Buffer.from(TEST_PNG_BYTES).toString('base64'),
    mediaType: 'image/png',
    name: 'chat.png',
  });

  assert.equal(harness.findAllByTag('textarea')[0].props.value, '王总监：明早 9 点把报表发群里。');
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-ocr-status').props.children),
    '视觉模型已识别，可编辑后生成',
  );
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(harness.createdUrls.length, 1);
  assert.equal(harness.byClass('ypm-reply-preview-img').props.src, harness.createdUrls[0]);
});

test('non-empty draft appends OCR text on a new line, clears stale reply, and shows WinRT fallback notice', async () => {
  const harness = readyToSubmit(boot({
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          text: '补充：PPT 顺手也改一下。',
          engine: 'winrt-ocr',
          fallbackReason: 'no-vision-model',
        };
      },
    }),
  }), '第一段原话');

  // Generate an initial reply first so we can verify OCR clears stale reply.
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.ok(harness.byClass('ypm-reply-result-text'));

  const fileInput = harness.byClass('ypm-reply-file-input');
  await fileInput.props.onChange({ target: { files: [fakeImageFile({ name: 'extra.png' })], value: '' } });
  harness.render();

  assert.equal(harness.findAllByTag('textarea')[0].props.value, '第一段原话\n补充：PPT 顺手也改一下。');
  assert.equal(harness.byClass('ypm-reply-result-text'), undefined, 'stale reply must be cleared after OCR writes draft');
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-ocr-status').props.children),
    '已自动回退本机离线 OCR 识别，可编辑后生成',
  );
});

test('paste handles image clipboard items for OCR while leaving plain text paste untouched', async () => {
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url, init) => {
      ocrCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: '粘贴截图里的文字', engine: 'vision' };
        },
      };
    },
  });

  const textarea = harness.findAllByTag('textarea')[0];

  // Plain text paste must NOT preventDefault and must NOT call OCR.
  let textPrevented = 0;
  await textarea.props.onPaste({
    clipboardData: {
      items: [{ kind: 'string', type: 'text/plain' }],
      files: [],
    },
    preventDefault() { textPrevented += 1; },
  });
  assert.equal(textPrevented, 0);
  assert.equal(ocrCalls.length, 0);

  // Image paste prevents default and calls OCR.
  let imagePrevented = 0;
  await textarea.props.onPaste({
    clipboardData: {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => fakeImageFile({ name: 'pasted.png' }) }],
      files: [],
    },
    preventDefault() { imagePrevented += 1; },
  });
  harness.render();
  assert.equal(imagePrevented, 1);
  assert.equal(ocrCalls.length, 1);
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '粘贴截图里的文字');
});

test('page-level paste routes clipboard images to OCR and ignores editable targets', async () => {
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url) => {
      ocrCalls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: '页面粘贴截图里的文字', engine: 'vision' };
        },
      };
    },
  });
  const page = harness.byClass('ypm-reply-page');
  const imageData = () => ({
    items: [{ kind: 'file', type: 'image/png', getAsFile: () => fakeImageFile({ name: 'page-pasted.png' }) }],
    files: [],
  });

  assert.equal(typeof page.props.onPaste, 'function', 'the page must handle paste when focus is on the page container');
  let prevented = 0;
  await page.props.onPaste({
    target: page,
    clipboardData: imageData(),
    preventDefault() { prevented += 1; },
  });
  harness.render();
  assert.equal(prevented, 1);
  assert.equal(ocrCalls.length, 1);
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '页面粘贴截图里的文字');

  let textareaPrevented = 0;
  await page.props.onPaste({
    target: { tagName: 'TEXTAREA' },
    clipboardData: imageData(),
    preventDefault() { textareaPrevented += 1; },
  });
  assert.equal(textareaPrevented, 0, 'the textarea own paste handler must not be duplicated by the page');
  assert.equal(ocrCalls.length, 1);

  let editablePrevented = 0;
  await page.props.onPaste({
    target: { tagName: 'SPAN', isContentEditable: true },
    clipboardData: imageData(),
    preventDefault() { editablePrevented += 1; },
  });
  assert.equal(editablePrevented, 0, 'contenteditable host controls keep their own paste behavior');
  assert.equal(ocrCalls.length, 1);
});

test('drag-and-drop highlights dropzone and triggers OCR on dropped image', async () => {
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url, init) => {
      ocrCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: '拖入截图的文字', engine: 'vision' };
        },
      };
    },
  });

  const dropzone = harness.byClass('ypm-reply-dropzone');
  let dragOverPrevented = 0;
  dropzone.props.onDragOver({ preventDefault() { dragOverPrevented += 1; } });
  harness.render();
  assert.equal(dragOverPrevented, 1);
  assert.ok(harness.byClass('dragging'));
  assert.ok(harness.byClass('ypm-reply-drop-banner'));

  harness.byClass('ypm-reply-dropzone').props.onDragLeave({ currentTarget: { contains: () => false }, relatedTarget: null });
  harness.render();
  assert.equal(harness.byClass('dragging'), undefined);

  let dropPrevented = 0;
  await harness.byClass('ypm-reply-dropzone').props.onDrop({
    preventDefault() { dropPrevented += 1; },
    dataTransfer: { files: [fakeImageFile({ name: 'dropped.png' })] },
  });
  harness.render();
  assert.equal(dropPrevented, 1);
  assert.equal(ocrCalls.length, 1);
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '拖入截图的文字');
});

test('client pre-validates image MIME type, empty file, and 10 MiB limit without calling fetch', async () => {
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url, init) => {
      ocrCalls.push({ url, init });
      return { ok: true, status: 200, async json() { return { ok: true, text: 'x', engine: 'vision' }; } };
    },
  });

  const fileInput = harness.byClass('ypm-reply-file-input');

  await fileInput.props.onChange({ target: { files: [fakeImageFile({ type: 'image/svg+xml' })], value: '' } });
  harness.render();
  assert.match(normalizeText(harness.byClass('ypm-reply-ocr-error').props.children), /PNG、JPEG、WebP 或 GIF/u);

  await fileInput.props.onChange({ target: { files: [fakeImageFile({ size: 0 })], value: '' } });
  harness.render();
  assert.match(normalizeText(harness.byClass('ypm-reply-ocr-error').props.children), /为空/u);

  await fileInput.props.onChange({ target: { files: [fakeImageFile({ size: MAX_OCR_IMAGE_BYTES + 1 })], value: '' } });
  harness.render();
  assert.match(normalizeText(harness.byClass('ypm-reply-ocr-error').props.children), /10 MiB/u);

  assert.equal(ocrCalls.length, 0);
  assert.equal(harness.createdUrls.length, 0);
});

test('browser OCR reads the picked image through FileReader as a base64 data URL', async () => {
  const bytes = new TextEncoder().encode('hello');
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url, init) => {
      ocrCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: 'FileReader 路径识别', engine: 'vision' };
        },
      };
    },
  });
  const file = fakeImageFile({ bytes, name: 'reader.png' });
  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [file], value: 'C:\\fakepath\\reader.png' },
  });
  harness.render();

  assert.equal(harness.fileReader.reads.length, 1, 'must read through the browser FileReader readAsDataURL path');
  assert.deepEqual(harness.fileReader.reads[0], {
    method: 'readAsDataURL',
    name: 'reader.png',
    type: 'image/png',
    size: bytes.byteLength,
  });
  assert.equal(ocrCalls.length, 1);
  assert.equal(ocrCalls[0].url, 'ypm-reply-api/ocr');
  const body = JSON.parse(ocrCalls[0].init.body);
  assert.equal(body.dataBase64, 'aGVsbG8=', 'base64 comes from the real bytes of the file');
  assert.equal(body.mediaType, 'image/png');
  assert.equal(body.name, 'reader.png');
  assert.equal(harness.findAllByTag('textarea')[0].props.value, 'FileReader 路径识别');
  assert.equal(harness.byClass('ypm-reply-ocr-error'), undefined);
  assert.equal(harness.byClass('ypm-reply-ocr-status').props.children, '视觉模型已识别，可编辑后生成');
});

test('browser OCR rejects malformed data URLs and FileReader error/abort as unreadable images without uploading', async () => {
  const cases = [
    {
      name: 'malformed base64 data URL',
      setup(harness) {
        harness.fileReader.transformResult = () => 'data:image/png;base64,@@not-base64@@';
      },
    },
    {
      name: 'non-string FileReader result',
      setup(harness) {
        harness.fileReader.transformResult = () => 42;
      },
    },
    {
      name: 'FileReader read error',
      setup(harness) {
        harness.fileReader.outcome = 'error';
      },
    },
    {
      name: 'FileReader read abort',
      setup(harness) {
        harness.fileReader.outcome = 'abort';
      },
    },
  ];
  for (const entry of cases) {
    const ocrCalls = [];
    const harness = boot({
      fetch: async (url, init) => {
        ocrCalls.push({ url, init });
        return { ok: true, status: 200, async json() { return { ok: true, text: 'x', engine: 'vision' }; } };
      },
    });
    harness.setDraft('已有草稿');
    entry.setup(harness);
    await harness.byClass('ypm-reply-file-input').props.onChange({
      target: { files: [fakeImageFile({ name: 'broken.png' })], value: '' },
    });
    harness.render();

    assert.equal(harness.fileReader.reads.length, 1, `${entry.name}: readAsDataURL was attempted`);
    assert.equal(ocrCalls.length, 0, `${entry.name}: must not upload when reading fails`);
    assert.equal(
      normalizeText(harness.byClass('ypm-reply-ocr-error').props.children),
      '无法读取该图片文件，请重试。',
      entry.name,
    );
    assert.equal(harness.byClass('ypm-reply-preview-img'), undefined, `${entry.name}: preview cleared`);
    assert.equal(harness.createdUrls.length, 1, entry.name);
    assert.deepEqual(harness.revokedUrls, harness.createdUrls, `${entry.name}: preview ObjectURL revoked`);
    assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false, `${entry.name}: submit usable again`);
    assert.equal(harness.findAllByTag('textarea')[0].props.value, '已有草稿', `${entry.name}: draft untouched`);
  }
});

test('preview ObjectURL is revoked on replacement, manual removal, and unmount without leaking', async () => {
  const harness = boot();
  const fileInput = harness.byClass('ypm-reply-file-input');

  await fileInput.props.onChange({ target: { files: [fakeImageFile({ name: 'first.png' })], value: '' } });
  harness.render();
  assert.equal(harness.createdUrls.length, 1);
  assert.deepEqual(harness.revokedUrls, []);

  // Uploading a second image revokes the first ObjectURL.
  await fileInput.props.onChange({ target: { files: [fakeImageFile({ name: 'second.png' })], value: '' } });
  harness.render();
  assert.equal(harness.createdUrls.length, 2);
  assert.deepEqual(harness.revokedUrls, [harness.createdUrls[0]]);

  // Removing preview revokes the second ObjectURL.
  harness.clickByClass('ypm-reply-preview-clear');
  harness.render();
  assert.deepEqual(harness.revokedUrls, [harness.createdUrls[0], harness.createdUrls[1]]);
  assert.equal(harness.byClass('ypm-reply-preview-img'), undefined);

  // Uploading a third image and unmounting revokes it cleanly.
  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'third.png' })], value: '' },
  });
  harness.render();
  assert.equal(harness.createdUrls.length, 3);
  harness.unmount();
  assert.deepEqual(harness.revokedUrls, harness.createdUrls);
});

test('clear text button resets draft and is disabled when draft is empty', () => {
  const harness = boot();
  assert.equal(harness.byClass('ypm-reply-clear-btn').props.disabled, true);
  harness.setDraft('一段待清空的原话');
  assert.equal(harness.byClass('ypm-reply-clear-btn').props.disabled, false);

  harness.clickByClass('ypm-reply-clear-btn');
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '');
  assert.equal(harness.byClass('ypm-reply-clear-btn').props.disabled, true);
});

test('OCR and generation are mutually exclusive, and canceling OCR aborts and ignores late responses', async () => {
  let resolveOcr;
  let capturedOcrSignal;
  let ocrFetchCount = 0;
  let commandCalls = 0;
  const harness = boot({
    execute: async () => {
      commandCalls += 1;
      return successResponse();
    },
    fetch: (_url, init) => {
      ocrFetchCount += 1;
      capturedOcrSignal = init.signal;
      return new Promise((resolve) => { resolveOcr = resolve; });
    },
  });

  harness.setDraft('已有草稿');
  const ocrPending = harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  // Wait for readFileAsBase64 microtask to reach fetch.
  await new Promise((resolve) => setImmediate(resolve));
  harness.render();

  assert.equal(ocrFetchCount, 1);
  assert.equal(capturedOcrSignal.aborted, false);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true, 'submit disabled while OCR runs');
  assert.equal(harness.byClass('ypm-reply-upload-btn').props.disabled, true, 'upload disabled while OCR runs');
  assert.equal(harness.byClass('ypm-reply-clear-btn').props.disabled, true, 'clear disabled while OCR runs');
  assert.ok(harness.byClass('ypm-reply-ocr-cancel'));
  assert.equal(harness.byClass('ypm-reply-empty'), undefined, 'empty prompt hidden while OCR is busy');

  // Concurrent submit and concurrent OCR attempts are ignored.
  await harness.clickByClass('ypm-reply-submit');
  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'second.png' })], value: '' },
  });
  assert.equal(commandCalls, 0);
  assert.equal(ocrFetchCount, 1);

  // Cancel OCR aborts signal and unlocks form; late response is ignored.
  harness.clickByClass('ypm-reply-ocr-cancel');
  harness.render();
  assert.equal(capturedOcrSignal.aborted, true);
  assert.equal(normalizeText(harness.byClass('ypm-reply-ocr-status').props.children), '已取消图片识别。');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);

  resolveOcr({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '迟到的识别文本', engine: 'vision' };
    },
  });
  await ocrPending;
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '已有草稿', 'cancelled OCR must not modify draft');
  assert.ok(harness.byClass('ypm-reply-empty'), 'empty prompt returns once OCR stops without a result');

  // While generation is running, OCR trigger is ignored and upload button is disabled.
  let releaseGenerate;
  let ocrDuringGen = 0;
  const genHarness = readyToSubmit(boot({
    execute: () => new Promise((resolve) => { releaseGenerate = resolve; }),
    fetch: async () => {
      ocrDuringGen += 1;
      return { ok: true, status: 200, async json() { return { ok: true, text: 'x', engine: 'vision' }; } };
    },
  }));
  const genPending = genHarness.clickByClass('ypm-reply-submit');
  genHarness.render();
  assert.equal(genHarness.byClass('ypm-reply-upload-btn').props.disabled, true);
  assert.equal(genHarness.byClass('ypm-reply-empty'), undefined, 'empty prompt hidden while generating');
  await genHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  assert.equal(ocrDuringGen, 0);
  releaseGenerate(successResponse());
  await genPending;
  genHarness.render();
  assert.equal(genHarness.byClass('ypm-reply-upload-btn').props.disabled, false);
});

test('unmounting during in-flight OCR aborts request, revokes URL, and writes no retired state', async () => {
  let capturedSignal;
  let releaseOcr;
  const harness = boot({
    fetch: (_url, init) => {
      capturedSignal = init.signal;
      return new Promise((resolve) => { releaseOcr = resolve; });
    },
  });

  const pending = harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  harness.render();
  assert.equal(capturedSignal.aborted, false);
  assert.equal(harness.createdUrls.length, 1);

  harness.unmount();
  assert.equal(capturedSignal.aborted, true);
  assert.deepEqual(harness.revokedUrls, harness.createdUrls);

  releaseOcr({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '卸载后才返回的文字', engine: 'vision' };
    },
  });
  await pending;
  assert.equal(harness.retiredStateWrites, 0);
});

test('OCR completion and cancellation return body focus to the textarea without stealing external or in-page focus', async () => {
  // 1. OCR finishes with focus fallen back to document.body -> returns to the textarea.
  let releaseBodyOcr;
  const bodyHarness = boot({
    fetch: () => new Promise((resolve) => { releaseBodyOcr = resolve; }),
  });
  const bodyPending = bodyHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  bodyHarness.render();
  bodyHarness.document.activeElement = bodyHarness.document.body;

  releaseBodyOcr({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '识别完成后的文字', engine: 'vision' };
    },
  });
  await bodyPending;
  bodyHarness.render();
  assert.equal(bodyHarness.document.activeElement, bodyHarness.findAllByTag('textarea')[0]);

  // 2. OCR cancelled with focus on document.body -> returns to the textarea.
  let releaseCancelOcr;
  const cancelHarness = boot({
    fetch: () => new Promise((resolve) => { releaseCancelOcr = resolve; }),
  });
  const cancelPending = cancelHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  cancelHarness.render();
  cancelHarness.document.activeElement = cancelHarness.document.body;

  cancelHarness.clickByClass('ypm-reply-ocr-cancel');
  cancelHarness.render();
  assert.equal(cancelHarness.document.activeElement, cancelHarness.findAllByTag('textarea')[0]);
  releaseCancelOcr({ ok: true, status: 200, async json() { return { ok: true, text: 'late', engine: 'vision' }; } });
  await cancelPending;

  // 3. OCR finishes while user focused an external host control -> must NOT steal focus.
  let releaseOutsideOcr;
  const outsideHarness = boot({
    fetch: () => new Promise((resolve) => { releaseOutsideOcr = resolve; }),
  });
  const outsidePending = outsideHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  outsideHarness.render();
  const outsideControl = { name: 'DSH host sidebar search' };
  outsideHarness.document.activeElement = outsideControl;

  releaseOutsideOcr({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '外部焦点测试文字', engine: 'vision' };
    },
  });
  await outsidePending;
  outsideHarness.render();
  assert.equal(outsideHarness.document.activeElement, outsideControl, 'must not steal focus from external host control');

  // 4. OCR finishes with focus still inside the page (for example a preview button)
  // -> leave that control focused instead of pulling focus up to <main>.
  let releaseInsideOcr;
  const insideHarness = boot({
    fetch: () => new Promise((resolve) => { releaseInsideOcr = resolve; }),
  });
  const insidePending = insideHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  insideHarness.render();
  const insideFocus = { name: 'preview control inside the page' };
  insideHarness.document.activeElement = insideFocus;

  releaseInsideOcr({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '页内焦点测试文字', engine: 'vision' };
    },
  });
  await insidePending;
  insideHarness.render();
  assert.equal(insideHarness.document.activeElement, insideFocus);
});

test('form completeness is driven only by a non-empty normalized draft; the three selects have no empty path', async () => {
  const commandCalls = [];
  const harness = boot({
    execute: async (...args) => {
      commandCalls.push(args);
      return successResponse();
    },
  });

  // Every select always holds one of its rendered options and every option
  // value is a non-empty, enabled string, so the old effort/occasion/target
  // guards could never fail.
  const selects = harness.findAllByTag('select');
  assert.deepEqual(selects.map((select) => select.props.value), ['low', 'group', 'A']);
  for (const select of selects) {
    const options = optionsOf(select);
    assert.ok(options.length > 0);
    assert.ok(options.every((option) => typeof option.value === 'string' && option.value.length > 0), 'no option has an empty value');
    assert.ok(options.every((option) => option.disabled === false), 'no option is disabled');
    assert.ok(options.some((option) => option.value === select.props.value), 'current value is always one of the rendered options');
  }

  // Whitespace-only draft is incomplete with default selections: disabled + notice, no request.
  harness.setDraft('   \n\t ');
  const submit = harness.byClass('ypm-reply-submit');
  assert.equal(submit.props.disabled, true);
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-incomplete').props.children),
    '请先填写对方原话，再点击「生成回函」。',
  );
  assert.equal(await submit.props.onClick(), undefined);
  assert.equal(commandCalls.length, 0);

  // A real draft with untouched default selections is complete and submits the defaults.
  harness.setDraft('王哥，你抽空弄一下');
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(harness.byClass('ypm-reply-incomplete'), undefined);
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(commandCalls.length, 1);
  const request = JSON.parse(commandCalls[0][1].slice('/ypm-reply '.length));
  assert.deepEqual(request, { effort: 'low', occasion: 'group', target: 'A', text: '王哥，你抽空弄一下' });
  assert.ok(harness.byClass('ypm-reply-result-text'));
});

test('appending OCR text that exceeds 20000 code points disables submit and shows tooLong warning', async () => {
  const harness = boot({
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, text: '😀'.repeat(5), engine: 'vision' };
      },
    }),
  });
  harness.setDraft('😀'.repeat(19_998));
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);

  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  harness.render();

  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, true);
  assert.ok(harness.byClass('over'));
  assert.equal(normalizeText(harness.byClass('ypm-reply-count').props.children), '20001 / 20000');
  assert.match(normalizeText(harness.byClass('ypm-reply-incomplete').props.children), /20000/u);
});

test('plain text dragOver and drop are not intercepted or highlighted as file drops', async () => {
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url, init) => {
      ocrCalls.push({ url, init });
      return { ok: true, status: 200, async json() { return { ok: true, text: 'x', engine: 'vision' }; } };
    },
  });

  const dropzone = harness.byClass('ypm-reply-dropzone');
  let dragOverPrevented = 0;
  dropzone.props.onDragOver({
    preventDefault() { dragOverPrevented += 1; },
    dataTransfer: {
      types: ['text/plain'],
      files: [],
      items: [{ kind: 'string', type: 'text/plain' }],
    },
  });
  harness.render();
  assert.equal(dragOverPrevented, 0, 'plain text dragOver must not call preventDefault');
  assert.equal(harness.byClass('dragging'), undefined, 'plain text dragOver must not highlight dropzone');
  assert.equal(harness.byClass('ypm-reply-drop-banner'), undefined);

  let dropPrevented = 0;
  await harness.byClass('ypm-reply-dropzone').props.onDrop({
    preventDefault() { dropPrevented += 1; },
    dataTransfer: {
      types: ['text/plain'],
      files: [],
      items: [{ kind: 'string', type: 'text/plain' }],
    },
  });
  harness.render();
  assert.equal(dropPrevented, 0, 'plain text drop must not call preventDefault');
  assert.equal(ocrCalls.length, 0);
});

test('page-level dragOver and drop of a link/URI payload are consumed to prevent document navigation', async () => {
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url) => {
      ocrCalls.push(url);
      return { ok: true, status: 200, async json() { return { ok: true, text: 'x', engine: 'vision' }; } };
    },
  });
  const page = harness.byClass('ypm-reply-page');
  let dragOverPrevented = 0;
  page.props.onDragOver({
    target: page,
    preventDefault() { dragOverPrevented += 1; },
    dataTransfer: {
      types: ['text/uri-list'],
      files: [],
      items: [{ kind: 'string', type: 'text/uri-list' }],
      getData: () => 'https://example.invalid/',
    },
  });
  harness.render();
  assert.equal(dragOverPrevented, 1);
  assert.equal(harness.byClass('dragging'), undefined);
  assert.equal(harness.byClass('ypm-reply-drop-banner'), undefined);

  let prevented = 0;

  await harness.byClass('ypm-reply-page').props.onDrop({
    target: harness.byClass('ypm-reply-page'),
    preventDefault() { prevented += 1; },
    dataTransfer: {
      types: ['text/uri-list'],
      files: [],
      items: [{ kind: 'string', type: 'text/uri-list' }],
      getData: () => 'https://example.invalid/',
    },
  });
  harness.render();

  assert.equal(prevented, 1);
  assert.equal(ocrCalls.length, 0);
  assert.equal(harness.byClass('dragging'), undefined);
});

test('while ReplyPage is mounted, document-level dragover/drop are consumed only outside the page and cleaned up on unmount', async () => {
  const harness = boot();
  const dragTypes = ['dragover', 'drop'];
  for (const type of dragTypes) {
    assert.equal(harness.listeners.get(type)?.size ?? 0, 1, `${type} listener registered once while mounted`);
  }
  const dispatch = (type, target, extra = {}) => {
    let prevented = 0;
    const event = { type, target, preventDefault() { prevented += 1; }, ...extra };
    for (const handler of harness.listeners.get(type) ?? []) handler(event);
    return prevented;
  };

  // Outside the page: a DSH sidebar/title-bar-like element, the document
  // element, and an event with no target must all be cancelled so Electron
  // cannot navigate the document away.
  const sidebarNode = harness.document.createElement('div');
  assert.equal(dispatch('dragover', sidebarNode), 1, 'dragover outside the page must be cancelled');
  assert.equal(dispatch('drop', sidebarNode), 1, 'drop outside the page must be cancelled');
  assert.equal(
    dispatch('drop', sidebarNode, { dataTransfer: { files: [fakeImageFile()], types: ['Files'] } }),
    1,
  );
  assert.equal(harness.fetchCalls.length, 0, 'the outside-page guard only cancels default, it does not run OCR');
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '');
  assert.equal(dispatch('dragover', harness.document.documentElement), 1);
  assert.equal(dispatch('drop', null), 1, 'events without a target are guarded too');

  // Inside the page: the document guard stays hands-off so the existing
  // main/textarea handlers are the only ones preventing default (no double handling).
  const page = harness.byClass('ypm-reply-page');
  const textarea = harness.findAllByTag('textarea')[0];
  assert.equal(dispatch('dragover', page), 0);
  assert.equal(dispatch('drop', page), 0);
  assert.equal(dispatch('dragover', textarea), 0);
  assert.equal(dispatch('drop', textarea), 0);

  // StrictMode effect replay must not stack duplicate document listeners.
  harness.replayEffectsLikeStrictMode();
  for (const type of dragTypes) {
    assert.equal(harness.listeners.get(type)?.size ?? 0, 1, `${type} listener stays single after effect replay`);
  }
  assert.equal(dispatch('drop', sidebarNode), 1);

  harness.unmount();
  for (const type of dragTypes) {
    assert.equal(harness.listeners.get(type)?.size ?? 0, 0, `${type} listener removed on unmount`);
  }
  assert.equal(dispatch('dragover', sidebarNode), 0);
  assert.equal(dispatch('drop', sidebarNode), 0);
});

test('moving the drag from the dropzone into a blank page area keeps dragging, and leaving the page clears it', async () => {
  const ocrCalls = [];
  const harness = boot({
    fetch: async (url, init) => {
      ocrCalls.push({ url, init });
      return { ok: true, status: 200, async json() { return { ok: true, text: '页面空白处拖入的文字', engine: 'vision' }; } };
    },
  });
  harness.byClass('ypm-reply-dropzone').props.onDragOver({ preventDefault() {} });
  harness.render();
  assert.ok(harness.byClass('dragging'));

  // Drag leaves the dropzone toward the page itself (blank area): keep highlight.
  harness.byClass('ypm-reply-dropzone').props.onDragLeave({
    currentTarget: harness.byClass('ypm-reply-dropzone'),
    relatedTarget: harness.byClass('ypm-reply-page'),
  });
  harness.render();
  assert.ok(harness.byClass('dragging'), 'moving within the page must not clear the drag state');
  assert.ok(harness.byClass('ypm-reply-drop-banner'));

  // Also when relatedTarget is a descendant inside the page (e.g. the textarea).
  harness.byClass('ypm-reply-dropzone').props.onDragLeave({
    currentTarget: harness.byClass('ypm-reply-dropzone'),
    relatedTarget: harness.findAllByTag('textarea')[0],
  });
  harness.render();
  assert.ok(harness.byClass('dragging'));

  // The page-level drop still receives the file: OCR runs and the state stays consistent.
  let pageDropPrevented = 0;
  await harness.byClass('ypm-reply-page').props.onDrop({
    target: harness.byClass('ypm-reply-page'),
    preventDefault() { pageDropPrevented += 1; },
    dataTransfer: { files: [fakeImageFile({ name: 'blank-area-drop.png' })] },
  });
  // The page handler does not return the OCR promise, so let the FileReader
  // microtask and the mocked fetch settle before asserting.
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  harness.render();
  assert.equal(pageDropPrevented, 1);
  assert.equal(ocrCalls.length, 1);
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '页面空白处拖入的文字');
  assert.equal(harness.byClass('dragging'), undefined, 'dropping ends the drag highlight');

  // Leaving the page entirely still clears dragging (relatedTarget outside the page).
  const leaving = boot();
  leaving.byClass('ypm-reply-dropzone').props.onDragOver({ preventDefault() {} });
  leaving.render();
  assert.ok(leaving.byClass('dragging'));
  leaving.byClass('ypm-reply-dropzone').props.onDragLeave({
    currentTarget: leaving.byClass('ypm-reply-dropzone'),
    relatedTarget: leaving.document.createElement('div'),
  });
  leaving.render();
  assert.equal(leaving.byClass('dragging'), undefined, 'leaving the page clears the drag highlight');

  // relatedTarget = null keeps the pre-existing clear behavior.
  leaving.byClass('ypm-reply-dropzone').props.onDragOver({ preventDefault() {} });
  leaving.render();
  assert.ok(leaving.byClass('dragging'));
  leaving.byClass('ypm-reply-dropzone').props.onDragLeave({
    currentTarget: leaving.byClass('ypm-reply-dropzone'),
    relatedTarget: null,
  });
  leaving.render();
  assert.equal(leaving.byClass('dragging'), undefined);
});

test('typing or generating clears stale ocrError while preserving valid OCR preview and engine status on edit', async () => {
  // 1. Pre-validation error (preview === null) clears when user types in textarea.
  const typeHarness = boot();
  await typeHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ type: 'image/svg+xml' })], value: '' },
  });
  typeHarness.render();
  assert.equal(typeHarness.byClass('ypm-reply-preview-img'), undefined);
  assert.ok(typeHarness.byClass('ypm-reply-ocr-error'));

  typeHarness.setDraft('手打的对方原话');
  assert.equal(typeHarness.byClass('ypm-reply-ocr-error'), undefined);

  // 2. Pre-validation error also clears when user starts generation with existing draft.
  const genHarness = readyToSubmit(boot());
  await genHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ type: 'image/svg+xml' })], value: '' },
  });
  genHarness.render();
  assert.equal(genHarness.byClass('ypm-reply-preview-img'), undefined);
  assert.ok(genHarness.byClass('ypm-reply-ocr-error'));

  await genHarness.clickByClass('ypm-reply-submit');
  genHarness.render();
  assert.equal(genHarness.byClass('ypm-reply-ocr-error'), undefined);
  assert.ok(genHarness.byClass('ypm-reply-result-text'));

  // 3. After a successful OCR, editing the draft keeps the preview thumbnail and engine status for side-by-side proofing.
  const okHarness = boot();
  await okHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'proof.png' })], value: '' },
  });
  okHarness.render();
  assert.ok(okHarness.byClass('ypm-reply-preview-img'));
  assert.equal(
    normalizeText(okHarness.byClass('ypm-reply-ocr-status').props.children),
    '视觉模型已识别，可编辑后生成',
  );

  okHarness.setDraft('王哥：明早把报表发群里。（已人工校对）');
  assert.ok(okHarness.byClass('ypm-reply-preview-img'), 'preview thumbnail stays visible for proofing');
  assert.equal(
    normalizeText(okHarness.byClass('ypm-reply-ocr-status').props.children),
    '视觉模型已识别，可编辑后生成',
    'engine status stays visible while editing',
  );
});

test('client anchors both HTTP routes to location.origin when the DSH page is nested or uses a custom scheme', async () => {
  const urls = [];
  const harness = boot(
    {
      location: { origin: 'https://dsh.example' },
      fetch: async (url) => {
        urls.push(url);
        if (String(url).endsWith('/ocr')) {
          return {
            ok: true,
            status: 200,
            async json() {
              return { ok: true, text: '识别到的文字', engine: 'vision' };
            },
          };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, text: SUCCESS_REPLY };
          },
        };
      },
    },
    { sessions: { byId: {} } },
  );

  readyToSubmit(harness, '王哥，抽空帮我看下');
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(urls[0], 'https://dsh.example/ypm-reply-api/generate');

  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  harness.render();
  assert.equal(urls[1], 'https://dsh.example/ypm-reply-api/ocr');
});

test('sidebar and main registrations return disposers to ctx.effect so unload removes both entries', () => {
  const harness = boot();
  const byLabel = new Map(harness.effectCleanups.map((entry) => [entry.label, entry.cleanup]));
  assert.equal(typeof byLabel.get('ypm-reply: sidebar entry'), 'function');
  assert.equal(typeof byLabel.get('ypm-reply: reply page'), 'function');

  byLabel.get('ypm-reply: sidebar entry')();
  byLabel.get('ypm-reply: reply page')();
  assert.deepEqual(harness.unregistered, ['sidebar.panellist', 'main']);
});

test('active-session discovery accepts Map and array snapshots, and a missing useSessions still renders the page', async () => {
  for (const byId of [
    new Map([
      ['bg', { id: 'bg', retainedBy: { mainView: 0 } }],
      ['active-map', { id: 'active-map', retainedBy: { mainView: 1 } }],
    ]),
    [
      { id: 'bg', retainedBy: { mainView: 0 } },
      { id: 'active-array', retainedBy: { mainView: 1 } },
    ],
  ]) {
    const calls = [];
    const harness = boot({
      execute: async (...args) => {
        calls.push(args);
        return successResponse();
      },
    }, { sessions: { byId } });
    readyToSubmit(harness);
    await harness.clickByClass('ypm-reply-submit');
    harness.render();
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], Array.isArray(byId) ? 'active-array' : 'active-map');
  }

  const fallback = boot({
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, text: SUCCESS_REPLY };
      },
    }),
  }, { useSessions: false, sessions: { byId: {} } });
  readyToSubmit(fallback);
  await fallback.clickByClass('ypm-reply-submit');
  fallback.render();
  assert.ok(fallback.byClass('ypm-reply-result-text'));
});

test('missing locale.bind keeps translated labels and interpolated values readable', () => {
  const harness = boot({ localeBind: false });
  assert.equal(harness.byClass('ypm-reply-submit').props.children, '生成回函');
  assert.equal(normalizeText(harness.byClass('ypm-reply-count').props.children), '0 / 20000');
  assert.equal(harness.getSlot('sidebar.panellist').definition.label(), '哈克回函');
});

test('command timeout reports a safe error, unlocks the form, and clears its timer', async () => {
  let timer = null;
  let clearedId = null;
  let calls = 0;
  const harness = readyToSubmit(boot({
    execute: () => {
      calls += 1;
      return new Promise(() => {});
    },
    setTimeout: (fn, ms) => {
      timer = { fn, ms };
      return 17;
    },
    clearTimeout: (id) => { clearedId = id; },
  }));

  const pending = harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(calls, 1);
  assert.ok(timer);
  assert.equal(timer.ms, 180000);
  timer.fn();
  await pending;
  harness.render();

  assert.match(normalizeText(harness.byClass('ypm-reply-error').props.children), /请求超时/u);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(clearedId, 17);
});

test('HTTP generate timeout aborts the dangling fetch and reports a safe timeout error', async () => {
  let timer = null;
  let capturedSignal = null;
  const harness = readyToSubmit(boot(
    {
      fetch: (_url, init) => new Promise((_resolve, reject) => {
        capturedSignal = init.signal;
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
      setTimeout: (fn, ms) => {
        timer = { fn, ms };
        return 18;
      },
      clearTimeout: () => {},
    },
    { sessions: { byId: {} } },
  ));

  const pending = harness.clickByClass('ypm-reply-submit');
  assert.ok(capturedSignal);
  assert.equal(capturedSignal.aborted, false);
  assert.equal(timer.ms, 180000);
  timer.fn();
  await pending;
  harness.render();
  assert.equal(capturedSignal.aborted, true);
  assert.match(normalizeText(harness.byClass('ypm-reply-error').props.children), /请求超时/u);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
});

test('OCR timeout reports a safe error, unlocks the form, and clears its timer', async () => {
  let timer = null;
  let cleared = false;
  let capturedSignal = null;
  const harness = boot({
    fetch: (_url, init) => new Promise((_resolve, reject) => {
      capturedSignal = init.signal;
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
    setTimeout: (fn, ms) => {
      timer = { fn, ms };
      return 19;
    },
    clearTimeout: (id) => {
      assert.equal(id, 19);
      cleared = true;
    },
  });
  harness.setDraft('手动输入的原话');
  const pending = harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(timer);
  assert.equal(timer.ms, 120000);
  timer.fn();
  await pending;
  harness.render();
  assert.equal(capturedSignal.aborted, true);
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-ocr-error').props.children),
    '图片识别超时，请重试或手动输入。',
  );
  assert.equal(harness.byClass('ypm-reply-ocr-cancel'), undefined);
  assert.equal(harness.byClass('ypm-reply-submit').props.disabled, false);
  assert.equal(cleared, true);
});

test('a 2xx non-JSON OCR response uses the generic failure message instead of reporting HTTP 200', async () => {
  const harness = boot({
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        throw new SyntaxError('not json');
      },
    }),
  });
  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  harness.render();
  const text = normalizeText(harness.byClass('ypm-reply-ocr-error').props.children);
  assert.equal(text, '图片识别失败，请重试或手动输入。');
  assert.doesNotMatch(text, /HTTP 200/u);
});

test('the main slot adapter keys ReplyPage by hook availability so a later host hook remounts safely', async () => {
  const calls = [];
  const harness = boot({
    execute: async (...args) => {
      calls.push(args);
      return successResponse();
    },
  }, {
    useSessions: false,
    sessions: { byId: { 'active-late': { id: 'active-late', retainedBy: { mainView: 1 } } } },
  });

  const main = harness.getSlot('main');
  const t = (key) => key;
  const first = main.component({ t });
  const second = main.component({ t });
  assert.equal(typeof first.props.useSessions, 'function', 'a missing useSessions becomes a hook-shaped fallback');
  assert.equal(first.props.useSessions, second.props.useSessions, 'the fallback has a stable identity');
  const provided = () => undefined;
  assert.equal(main.component({ useSessions: provided, t }).props.useSessions, provided);
  assert.equal(first.props.key, 'fallback-sessions');
  assert.equal(main.component({ useSessions: provided, t }).props.key, 'host-sessions');
  assert.match(harness.sources, /const activeSessionId = useSessions\(selectActiveSessionId\);/u);
  assert.doesNotMatch(harness.sources, /const selectSessions = typeof useSessions === 'function'/u);

  readyToSubmit(harness);
  assert.equal(harness.sessionHookCalls.length, 0, 'no host session hook is available yet');
  const draft = '王哥，你抽空把报表整理一下，明早给我。';
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['high', 'private', 'C'],
  );

  // The host hook appears later while the fallback page is mounted. Swapping a
  // zero-hook fallback for a real hooks-using store hook would otherwise change
  // the hook count in place, so the key forces a clean remount with fresh state.
  harness.render({ useSessions: true });
  assert.equal(harness.sessionHookCalls.length, 1, 'the page calls its session hook prop once per render');
  assert.deepEqual(
    harness.findAllByTag('select').map((select) => select.props.value),
    ['low', 'group', 'A'],
  );
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '');

  harness.setDraft(draft);
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'active-late', 'the now-available hook provides the active session');
});

test('OCR errors keep server messages and HTTP status wording through the shared HTTP error reader', async () => {
  const cases = [
    {
      status: 503,
      body: { ok: false, error: '   ' },
      expected: '图片识别失败：HTTP 503',
    },
    {
      status: 400,
      body: { ok: false, error: '  视觉模型未配置  ' },
      expected: '图片识别失败：视觉模型未配置',
    },
    {
      status: 502,
      body: null,
      expected: '图片识别失败：HTTP 502',
    },
  ];
  for (const entry of cases) {
    const harness = boot({
      fetch: async () => ({
        ok: false,
        status: entry.status,
        async json() {
          if (entry.body === null) throw new SyntaxError('not json');
          return entry.body;
        },
      }),
    });
    await harness.byClass('ypm-reply-file-input').props.onChange({
      target: { files: [fakeImageFile()], value: '' },
    });
    harness.render();
    assert.equal(
      normalizeText(harness.byClass('ypm-reply-ocr-error').props.children),
      entry.expected,
    );
  }
});

test('the default fetch mock recognizes an origin-anchored OCR URL when location is provided', async () => {
  const harness = boot({ location: { origin: 'https://dsh.example' } });
  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile()], value: '' },
  });
  harness.render();
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.fetchCalls[0].url, 'https://dsh.example/ypm-reply-api/ocr');
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '王哥：明早把报表发群里。');
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-ocr-status').props.children),
    '视觉模型已识别，可编辑后生成',
  );
});

function textClipboard(text) {
  return {
    getData(type) {
      return type === 'text/plain' ? text : '';
    },
    items: [],
    files: [],
  };
}

function imageClipboard(name = 'pasted.png') {
  return {
    getData: () => '',
    items: [{ kind: 'file', type: 'image/png', getAsFile: () => fakeImageFile({ name }) }],
    files: [],
  };
}

test('opening the reply page focuses its main region so keyboard paste works immediately', () => {
  const harness = boot();
  const page = harness.byClass('ypm-reply-page');
  assert.equal(page.props.tabIndex, -1);
  assert.equal(harness.document.activeElement, page);
  assert.equal(page.focusCalls, 1);
});

test('remounting the reply page when the host hook appears moves focus to the new page', () => {
  const harness = boot({}, {
    useSessions: false,
    sessions: { byId: { 'active-late': { id: 'active-late', retainedBy: { mainView: 1 } } } },
  });
  const oldPage = harness.byClass('ypm-reply-page');
  assert.equal(harness.document.activeElement, oldPage);

  harness.render({ useSessions: true });
  const newPage = harness.byClass('ypm-reply-page');
  assert.notEqual(newPage, oldPage);
  assert.equal(harness.document.activeElement, newPage);
  assert.equal(newPage.focusCalls, 1);
});

test('paste with text from outside the page (or on the focused page) enters the draft, while editable targets keep native paste', () => {
  const pageHarness = boot();
  const page = pageHarness.byClass('ypm-reply-page');
  let pagePrevented = 0;
  page.props.onPaste({
    target: page,
    clipboardData: textClipboard('页面聚焦时粘贴的原话'),
    preventDefault() { pagePrevented += 1; },
  });
  assert.equal(pagePrevented, 1);
  pageHarness.render();
  assert.equal(pageHarness.findAllByTag('textarea')[0].props.value, '页面聚焦时粘贴的原话');
  assert.equal(pageHarness.fetchCalls.length, 0);

  // Focus sits on host chrome outside the page (for example a sidebar entry
  // button just clicked): document-level paste must still reach the textarea.
  const harness = boot();
  const outside = harness.document.createElement('button');
  harness.document.activeElement = outside;
  const textareaHost = harness.findAllByTag('textarea')[0];
  const { event } = harness.dispatchDocumentEvent('paste', {
    target: outside,
    clipboardData: textClipboard('侧栏入口聚焦时粘贴的原话'),
  });
  assert.equal(event.defaultPrevented, true);
  assert.equal(harness.document.activeElement, textareaHost, 'the textarea is focused after routed text');
  assert.equal(textareaHost.focusCalls, 1);
  assert.equal(harness.fetchCalls.length, 0);
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '侧栏入口聚焦时粘贴的原话');

  // A focused host input keeps the browser's native paste untouched.
  const outsideInput = { tagName: 'INPUT', isContentEditable: false };
  harness.document.activeElement = outsideInput;
  const editablePaste = harness.dispatchDocumentEvent('paste', {
    target: outsideInput,
    clipboardData: textClipboard('不该进入原话框的文字'),
  });
  assert.equal(editablePaste.event.defaultPrevented ?? false, false);
  assert.equal(harness.document.activeElement, outsideInput);
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '侧栏入口聚焦时粘贴的原话');

  // In-page editable targets are left to their own handlers (the textarea
  // element handles its own paste); the document-level listener stays out.
  const inPage = harness.findAllByTag('textarea')[0];
  harness.document.activeElement = inPage;
  const inPagePaste = harness.dispatchDocumentEvent('paste', {
    target: inPage,
    clipboardData: imageClipboard('inside.png'),
  });
  assert.equal(inPagePaste.event.defaultPrevented ?? false, false);
  assert.equal(harness.fetchCalls.length, 0);

  // Empty clipboard on a non-editable target is a no-op.
  const emptyPaste = harness.dispatchDocumentEvent('paste', {
    target: harness.document.body,
    clipboardData: textClipboard(''),
  });
  assert.equal(emptyPaste.event.defaultPrevented ?? false, false);
});

test('text pasted outside an editable area appends to an existing draft on a new line', () => {
  const harness = boot();
  harness.setDraft('第一段原话\n\n');
  let prevented = 0;
  harness.byClass('ypm-reply-page').props.onPaste({
    target: harness.byClass('ypm-reply-page'),
    clipboardData: textClipboard('补充的一句'),
    preventDefault() { prevented += 1; },
  });
  assert.equal(prevented, 1);
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '第一段原话\n补充的一句');

  // An empty (or whitespace-only) draft takes the pasted text as-is.
  harness.setDraft('   ');
  const page = harness.byClass('ypm-reply-page');
  page.props.onPaste({
    target: page,
    clipboardData: textClipboard('只有这一段'),
    preventDefault() { prevented += 1; },
  });
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '只有这一段');
});

test('paste on the host textarea keeps native paste, whether handled by the page or by the document default target', () => {
  const harness = boot();
  harness.setDraft('已有原话');
  const page = harness.byClass('ypm-reply-page');
  const textareaHost = harness.findAllByTag('textarea')[0];
  assert.equal(textareaHost.tagName, 'TEXTAREA');
  assert.equal(textareaHost.isContentEditable, false);
  assert.equal(textareaHost.closest('textarea, input, select'), textareaHost);

  let prevented = 0;
  page.props.onPaste({
    target: textareaHost,
    clipboardData: textClipboard('不该被页面接管的文字'),
    preventDefault() { prevented += 1; },
  });
  assert.equal(prevented, 0, 'the page must not take over native paste in its textarea');
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '已有原话');

  // The document-level default target is document.activeElement, here the
  // focused textarea host; the capture listener must leave it alone as well.
  const focusedTextarea = harness.findAllByTag('textarea')[0];
  focusedTextarea.focus();
  assert.equal(harness.document.activeElement, focusedTextarea);
  const { event } = harness.dispatchDocumentEvent('paste', {
    clipboardData: textClipboard('文档默认目标粘贴的文字'),
  });
  assert.equal(event.target, focusedTextarea);
  assert.equal(event.defaultPrevented ?? false, false);
  harness.render();
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '已有原话');
});

test('paste with only an image while focus is on the document body still runs OCR into the textarea', async () => {
  const harness = boot({
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, text: '页外粘贴截图的文字', engine: 'vision' };
      },
    }),
  });
  harness.document.activeElement = harness.document.body;
  const { event, results } = harness.dispatchDocumentEvent('paste', {
    target: harness.document.body,
    clipboardData: imageClipboard('focus-outside.png'),
  });
  assert.equal(event.defaultPrevented, true);
  assert.equal(results.length, 1);
  await results[0];
  harness.render();
  assert.equal(harness.fetchCalls.length, 1);
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '页外粘贴截图的文字');
});

test('Escape leaves the reply page from the page or document body, and document paste/keydown listeners stay single and clean up', () => {
  const harness = boot();
  const page = harness.byClass('ypm-reply-page');
  const textarea = harness.findAllByTag('textarea')[0];
  const outside = harness.document.createElement('button');
  const listenerTypes = ['paste', 'keydown', 'dragover', 'drop'];
  for (const type of listenerTypes) {
    assert.equal(harness.listeners.get(type)?.size ?? 0, 1, `${type} listener registered once while mounted`);
  }
  for (const type of ['paste', 'dragover', 'drop']) {
    assert.equal(harness.listenerEntries.get(type)?.[0]?.capture, true, `${type} listener keeps its capture phase`);
  }
  assert.equal(harness.listenerEntries.get('keydown')?.[0]?.capture, false, 'keydown stays a bubbling listener');

  const cases = [
    { name: 'page itself', event: { target: page }, closes: true },
    { name: 'textarea inside the page', event: { target: textarea }, closes: true },
    { name: 'document body', event: { target: harness.document.body }, closes: true },
    { name: 'document element', event: { target: harness.document.documentElement }, closes: true },
    { name: 'host chrome outside the page', event: { target: outside }, closes: false },
    { name: 'defaultPrevented event', event: { target: page, defaultPrevented: true }, closes: false },
    { name: 'IME composing', event: { target: page, isComposing: true }, closes: false },
    { name: 'keyCode 229', event: { target: page, keyCode: 229 }, closes: false },
    { name: 'other key', event: { target: page, key: 'Enter' }, closes: false },
  ];
  for (const entry of cases) {
    harness.selectPanelCalls.length = 0;
    harness.dispatchDocumentEvent('keydown', { key: 'Escape', ...entry.event });
    assert.deepEqual(harness.selectPanelCalls, entry.closes ? [null] : [], entry.name);
  }

  harness.setDraft('会丢就麻烦了的草稿');
  const editingPage = harness.byClass('ypm-reply-page');
  const editingTextarea = harness.findAllByTag('textarea')[0];
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: editingTextarea });
  assert.deepEqual(harness.selectPanelCalls, [], 'Escape keeps a non-empty draft');
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: editingPage });
  assert.deepEqual(harness.selectPanelCalls, [], 'Escape on the page itself also keeps a non-empty draft');
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: harness.document.body });
  assert.deepEqual(harness.selectPanelCalls, [], 'Escape from the document body keeps a non-empty draft');
  harness.setDraft('   \n\t ');
  const emptyTextarea = harness.findAllByTag('textarea')[0];
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: emptyTextarea });
  assert.deepEqual(harness.selectPanelCalls, [null], 'Escape in an editable target still leaves an empty draft');
  harness.setDraft('');

  harness.replayEffectsLikeStrictMode();
  for (const type of listenerTypes) {
    assert.equal(harness.listeners.get(type)?.size ?? 0, 1, `${type} listener stays single after effect replay`);
  }
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: harness.byClass('ypm-reply-page') });
  assert.deepEqual(harness.selectPanelCalls, [null], 'Escape still leaves the page after effect replay');

  harness.unmount();
  for (const type of listenerTypes) {
    assert.equal(harness.listeners.get(type)?.size ?? 0, 0, `${type} listener removed on unmount`);
  }
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: page });
  assert.deepEqual(harness.selectPanelCalls, []);
});

test('the document harness dispatches capture listeners before bubble ones and removes them by phase', () => {
  const harness = boot();
  const order = [];
  const capture = () => order.push('capture');
  const bubble = () => order.push('bubble');
  // Register in reverse phase order: capture must still run first.
  harness.document.addEventListener('keydown', bubble);
  harness.document.addEventListener('keydown', capture, true);
  harness.dispatchDocumentEvent('keydown', { key: 'Enter', target: harness.document.body });
  assert.deepEqual(order, ['capture', 'bubble']);

  order.length = 0;
  harness.document.removeEventListener('keydown', capture);
  harness.dispatchDocumentEvent('keydown', { key: 'Enter', target: harness.document.body });
  assert.deepEqual(order, ['capture', 'bubble'], 'removeEventListener without capture must not remove the capture listener');

  order.length = 0;
  harness.document.removeEventListener('keydown', capture, true);
  harness.document.removeEventListener('keydown', bubble);
  harness.dispatchDocumentEvent('keydown', { key: 'Enter', target: harness.document.body });
  assert.deepEqual(order, []);
});

test('OCR bar shows recognizing status and a cancel button on both the preview and previewless busy paths', async () => {
  let resolvePreview;
  const withPreview = boot({
    fetch: () => new Promise((resolve) => { resolvePreview = resolve; }),
  });
  const pendingPreview = withPreview.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'preview.png' })], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  withPreview.render();
  assert.ok(withPreview.byClass('ypm-reply-preview-img'));
  assert.equal(normalizeText(withPreview.byClass('ypm-reply-ocr-status').props.children), '正在识别图片文字…');
  assert.equal(normalizeText(withPreview.byClass('ypm-reply-ocr-cancel').props.children), '取消识别');
  assert.equal(withPreview.byClass('ypm-reply-preview-clear'), undefined);
  withPreview.clickByClass('ypm-reply-ocr-cancel');
  withPreview.render();
  assert.equal(withPreview.byClass('ypm-reply-ocr-cancel'), undefined);
  assert.equal(normalizeText(withPreview.byClass('ypm-reply-ocr-status').props.children), '已取消图片识别。');
  resolvePreview({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '迟到的识别文本', engine: 'vision' };
    },
  });
  await pendingPreview;
  withPreview.render();

  let resolvePlain;
  const withoutPreview = boot({
    createObjectURL: false,
    fetch: () => new Promise((resolve) => { resolvePlain = resolve; }),
  });
  withoutPreview.setDraft('已有草稿');
  const pendingPlain = withoutPreview.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'plain.png' })], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  withoutPreview.render();
  assert.equal(withoutPreview.byClass('ypm-reply-preview-img'), undefined);
  assert.equal(
    normalizeText(withoutPreview.byClass('ypm-reply-ocr-status').props.children),
    '正在识别图片文字…',
    'the previewless busy branch keeps the recognizing status',
  );
  assert.ok(withoutPreview.byClass('ypm-reply-ocr-cancel'), 'cancel button still offered without a preview');
  assert.equal(withoutPreview.byClass('ypm-reply-preview-clear'), undefined);
  assert.equal(withoutPreview.byClass('ypm-reply-submit').props.disabled, true);
  withoutPreview.clickByClass('ypm-reply-ocr-cancel');
  withoutPreview.render();
  assert.equal(withoutPreview.byClass('ypm-reply-ocr-cancel'), undefined);
  assert.equal(normalizeText(withoutPreview.byClass('ypm-reply-ocr-status').props.children), '已取消图片识别。');
  assert.equal(withoutPreview.byClass('ypm-reply-submit').props.disabled, false);
  resolvePlain({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '迟到的识别文本', engine: 'vision' };
    },
  });
  await pendingPlain;
  withoutPreview.render();
  assert.equal(withoutPreview.findAllByTag('textarea')[0].props.value, '已有草稿', 'cancelled OCR does not touch the draft');
});

test('OCR precheck failures keep an existing preview and URL, clear status, keep the draft, and show the expected error', async () => {
  const cases = [
    {
      name: 'MIME type',
      file: fakeImageFile({ type: 'image/svg+xml', name: 'bad.svg' }),
      expected: '仅支持 PNG、JPEG、WebP 或 GIF 格式的图片。',
    },
    {
      name: 'empty file',
      file: fakeImageFile({ size: 0, name: 'empty.png' }),
      expected: '图片文件为空，请重新选择。',
    },
    {
      name: 'oversized file',
      file: fakeImageFile({ size: MAX_OCR_IMAGE_BYTES + 1, name: 'huge.png' }),
      expected: '图片超过 10 MiB 上限，请压缩或裁剪后再试。',
    },
  ];
  for (const entry of cases) {
    const harness = boot();
    await harness.byClass('ypm-reply-file-input').props.onChange({
      target: { files: [fakeImageFile({ name: 'setup.png' })], value: '' },
    });
    harness.render();
    assert.ok(harness.byClass('ypm-reply-preview-img'), entry.name);
    assert.equal(
      normalizeText(harness.byClass('ypm-reply-ocr-status').props.children),
      '视觉模型已识别，可编辑后生成',
      entry.name,
    );
    assert.equal(harness.fetchCalls.length, 1, entry.name);
    const oldPreviewUrl = harness.createdUrls[0];
    const readsBefore = harness.fileReader.reads.length;
    harness.setDraft('已有草稿');
    assert.equal(
      normalizeText(harness.byClass('ypm-reply-ocr-status').props.children),
      '视觉模型已识别，可编辑后生成',
      `${entry.name}: editing keeps the previous OCR status`,
    );

    await harness.byClass('ypm-reply-file-input').props.onChange({
      target: { files: [entry.file], value: '' },
    });
    harness.render();
    assert.ok(harness.byClass('ypm-reply-preview-img'), `${entry.name}: previous preview stays visible`);
    assert.equal(
      harness.byClass('ypm-reply-preview-img').props.src,
      oldPreviewUrl,
      `${entry.name}: previous preview URL stays valid`,
    );
    assert.equal(harness.byClass('ypm-reply-ocr-status'), undefined, `${entry.name}: previous status cleared`);
    assert.equal(harness.byClass('ypm-reply-ocr-cancel'), undefined, entry.name);
    assert.equal(
      normalizeText(harness.byClass('ypm-reply-ocr-error').props.children),
      entry.expected,
      entry.name,
    );
    assert.equal(harness.createdUrls.length, 1, `${entry.name}: no URL created for an invalid file`);
    assert.deepEqual(harness.revokedUrls, [], `${entry.name}: previous preview URL not revoked`);
    assert.equal(harness.fetchCalls.length, 1, `${entry.name}: no OCR request for an invalid file`);
    assert.equal(harness.fileReader.reads.length, readsBefore, `${entry.name}: invalid file is not read`);
    assert.equal(harness.findAllByTag('textarea')[0].props.value, '已有草稿', `${entry.name}: draft untouched`);
  }
});

test('a FileReader failure clears the new preview and OCR status before showing the read error', async () => {
  const harness = boot();
  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'ok.png' })], value: '' },
  });
  harness.render();
  assert.ok(harness.byClass('ypm-reply-preview-img'));
  assert.ok(harness.byClass('ypm-reply-ocr-status'));
  assert.equal(harness.createdUrls.length, 1);
  assert.deepEqual(harness.revokedUrls, []);

  harness.fileReader.outcome = 'error';
  await harness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'broken.png' })], value: '' },
  });
  harness.render();
  assert.equal(harness.byClass('ypm-reply-preview-img'), undefined);
  assert.equal(harness.byClass('ypm-reply-ocr-status'), undefined);
  assert.equal(normalizeText(harness.byClass('ypm-reply-ocr-error').props.children), '无法读取该图片文件，请重试。');
  assert.equal(harness.createdUrls.length, 2, 'the replacement preview was created before the read failed');
  assert.deepEqual(harness.revokedUrls, harness.createdUrls, 'old and failed replacement preview URLs are revoked');
});

test('the client harness computes sessionIdArg before sessions without a nested ternary', () => {
  const source = readFileSync(new URL('./helpers/client-harness.js', import.meta.url), 'utf8');
  assert.match(source, /const sessionIdArg = Object\.prototype\.hasOwnProperty\.call\(lastRenderArgs, 'sessionId'\)/u);
  assert.match(
    source,
    /const sessions = hasExplicitSessions\s*\?\s*lastRenderArgs\.sessions\s*:\s*sessionState\(sessionIdArg\);/u,
  );
  assert.doesNotMatch(source, /sessionState\(\s*Object\.prototype\.hasOwnProperty/u);
});

test('OCR success, HTTP failure, and cancellation refocus the textarea from the page or an in-page non-text control', async () => {
  // 1. Success while focus sits on <main> and a draft already exists.
  let releaseSuccess;
  const successHarness = boot({
    fetch: () => new Promise((resolve) => { releaseSuccess = resolve; }),
  });
  const successPending = successHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'focus-success.png' })], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  successHarness.render();
  successHarness.setDraft('已有草稿');
  const successPage = successHarness.byClass('ypm-reply-page');
  successPage.focus();
  assert.equal(successHarness.document.activeElement, successPage);

  releaseSuccess({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '识别完成后的文字', engine: 'vision' };
    },
  });
  await successPending;
  successHarness.render();
  assert.equal(
    successHarness.document.activeElement,
    successHarness.findAllByTag('textarea')[0],
    'OCR success moves focus from <main> to the textarea',
  );
  successHarness.selectPanelCalls.length = 0;
  successHarness.dispatchDocumentEvent('keydown', {
    key: 'Escape',
    target: successHarness.document.activeElement,
  });
  assert.deepEqual(successHarness.selectPanelCalls, [], 'Escape keeps the edited draft after OCR success');
  assert.equal(successHarness.findAllByTag('textarea')[0].props.value, '已有草稿\n识别完成后的文字');

  // 2. HTTP failure while focus sits on the in-page upload button.
  let releaseFailure;
  const failureHarness = boot({
    fetch: () => new Promise((resolve) => { releaseFailure = resolve; }),
  });
  const failurePending = failureHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'focus-failure.png' })], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  failureHarness.render();
  const uploadButton = failureHarness.byClass('ypm-reply-upload-btn');
  uploadButton.focus();
  assert.equal(failureHarness.document.activeElement, uploadButton);

  releaseFailure({
    ok: false,
    status: 503,
    async json() {
      return { ok: false, error: 'vision service unavailable' };
    },
  });
  await failurePending;
  failureHarness.render();
  assert.equal(
    failureHarness.document.activeElement,
    failureHarness.findAllByTag('textarea')[0],
    'OCR HTTP failure moves focus from an in-page non-text control to the textarea',
  );
  assert.ok(failureHarness.byClass('ypm-reply-ocr-error'));

  // 3. Cancellation while focus sits on <main>.
  let releaseCancel;
  const cancelHarness = boot({
    fetch: () => new Promise((resolve) => { releaseCancel = resolve; }),
  });
  const cancelPending = cancelHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'focus-cancel.png' })], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  cancelHarness.render();
  const cancelPage = cancelHarness.byClass('ypm-reply-page');
  cancelPage.focus();
  assert.equal(cancelHarness.document.activeElement, cancelPage);

  cancelHarness.clickByClass('ypm-reply-ocr-cancel');
  cancelHarness.render();
  assert.equal(
    cancelHarness.document.activeElement,
    cancelHarness.findAllByTag('textarea')[0],
    'OCR cancellation moves focus from <main> to the textarea',
  );
  releaseCancel({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: 'late', engine: 'vision' };
    },
  });
  await cancelPending;
});

test('Escape draft protection covers every focus target while a draft exists, including selects, buttons, and the page', () => {
  const harness = boot();
  harness.setDraft('会丢就麻烦了的草稿');
  const page = harness.byClass('ypm-reply-page');
  const textarea = harness.findAllByTag('textarea')[0];
  const select = harness.findAllByTag('select')[0];
  const fileInput = harness.byClass('ypm-reply-file-input');
  const backButton = harness.byClass('ypm-reply-back');
  const submitButton = harness.byClass('ypm-reply-submit');
  const uploadButton = harness.byClass('ypm-reply-upload-btn');
  assert.ok(page.contains(select), 'the select is inside the page');
  assert.ok(page.contains(fileInput), 'the file input is inside the page');

  const protectedTargets = [
    ['textarea', textarea],
    ['select', select],
    ['file input', fileInput],
    ['back button', backButton],
    ['submit button', submitButton],
    ['upload button', uploadButton],
    ['page itself', page],
    ['document body', harness.document.body],
    ['document element', harness.document.documentElement],
    ['text input', { tagName: 'INPUT', type: 'text', isContentEditable: false }],
    ['search input', { tagName: 'INPUT', type: 'search', isContentEditable: false }],
    ['number input', { tagName: 'INPUT', type: 'number', isContentEditable: false }],
    ['email input', { tagName: 'INPUT', type: 'email', isContentEditable: false }],
    ['input with default text type', { tagName: 'INPUT', isContentEditable: false }],
    ['contenteditable host', { tagName: 'DIV', isContentEditable: true }],
  ];
  for (const [name, target] of protectedTargets) {
    harness.selectPanelCalls.length = 0;
    harness.dispatchDocumentEvent('keydown', { key: 'Escape', target });
    assert.deepEqual(harness.selectPanelCalls, [], `${name}: Escape keeps a non-empty draft`);
  }

  harness.setDraft('   ');
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: harness.byClass('ypm-reply-page') });
  assert.deepEqual(harness.selectPanelCalls, [null], 'Escape leaves the page once the draft is only whitespace');

  harness.setDraft('');
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', {
    key: 'Escape',
    target: { tagName: 'INPUT', type: 'checkbox', isContentEditable: false },
  });
  assert.deepEqual(harness.selectPanelCalls, [], 'a checkbox target outside the page neither closes nor is treated as text editing');
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: harness.document.body });
  assert.deepEqual(harness.selectPanelCalls, [null], 'an empty draft still lets Escape leave from the document body');
});

test('browser OCR uses File.arrayBuffer when FileReader is unavailable and sends the same base64 payload', async () => {
  const bytes = Uint8Array.from({ length: 0x4000 + 17 }, (_, index) => (index * 73 + 11) % 256);
  async function runOcr(options) {
    const ocrCalls = [];
    const harness = boot({
      ...options,
      fetch: async (url, init) => {
        ocrCalls.push({ url, init });
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, text: '识别文字', engine: 'vision' };
          },
        };
      },
    });
    await harness.byClass('ypm-reply-file-input').props.onChange({
      target: { files: [fakeImageFile({ bytes, name: 'fallback.png' })], value: '' },
    });
    harness.render();
    return { harness, ocrCalls };
  }

  const readerRun = await runOcr({});
  const fallbackRun = await runOcr({ fileReader: false });
  assert.equal(readerRun.harness.fileReader.reads.length, 1, 'default harness still injects FileReader');
  assert.equal(fallbackRun.harness.fileReader.reads.length, 0, 'FileReader is unavailable in the fallback harness');
  assert.equal(readerRun.ocrCalls.length, 1);
  assert.equal(fallbackRun.ocrCalls.length, 1);
  assert.equal(fallbackRun.ocrCalls[0].url, 'ypm-reply-api/ocr');

  const readerBody = JSON.parse(readerRun.ocrCalls[0].init.body);
  const fallbackBody = JSON.parse(fallbackRun.ocrCalls[0].init.body);
  assert.equal(readerBody.dataBase64, Buffer.from(bytes).toString('base64'));
  assert.equal(fallbackBody.dataBase64, readerBody.dataBase64, 'arrayBuffer fallback matches the FileReader payload');
  assert.equal(fallbackBody.mediaType, 'image/png');
  assert.equal(fallbackBody.name, 'fallback.png');
  assert.equal(fallbackRun.harness.byClass('ypm-reply-ocr-error'), undefined);
  assert.equal(fallbackRun.harness.byClass('ypm-reply-ocr-status').props.children, '视觉模型已识别，可编辑后生成');
  assert.equal(fallbackRun.harness.findAllByTag('textarea')[0].props.value, '识别文字');
});

test('image paste while generating or recognizing is not swallowed and never starts a second OCR', async () => {
  // 1. While OCR is running, image pastes at the page and at the document body
  // must stay unhandled: no preventDefault, no extra read, no second request.
  let releaseFirstOcr;
  let ocrFetchCount = 0;
  const ocrHarness = boot({
    fetch: (url, init) => {
      ocrFetchCount += 1;
      const body = JSON.parse(init.body);
      if (body.name === 'first.png') {
        return new Promise((resolve) => { releaseFirstOcr = resolve; });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: '第二张识别', engine: 'vision' };
        },
      });
    },
  });
  const firstPending = ocrHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'first.png' })], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  ocrHarness.render();
  const busyPage = ocrHarness.byClass('ypm-reply-page');
  let pagePrevented = 0;
  const pageResult = busyPage.props.onPaste({
    target: busyPage,
    clipboardData: imageClipboard('during-ocr-page.png'),
    preventDefault() {
      pagePrevented += 1;
    },
  });
  assert.equal(pageResult, undefined);
  assert.equal(pagePrevented, 0, 'page-level image paste during OCR is not swallowed');

  const busyPaste = ocrHarness.dispatchDocumentEvent('paste', {
    target: ocrHarness.document.body,
    clipboardData: imageClipboard('during-ocr-body.png'),
  });
  assert.equal(busyPaste.event.defaultPrevented, false, 'document-level image paste during OCR is not swallowed');
  assert.deepEqual(busyPaste.results, [undefined]);
  assert.equal(ocrFetchCount, 1, 'no second OCR request while the first is running');
  assert.equal(ocrHarness.fileReader.reads.length, 1, 'busy image paste does not read the second image');

  releaseFirstOcr({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, text: '第一张识别', engine: 'vision' };
    },
  });
  await firstPending;
  ocrHarness.render();
  assert.equal(ocrHarness.findAllByTag('textarea')[0].props.value, '第一张识别');
  assert.equal(ocrFetchCount, 1);

  // 2. Once idle again, a non-editable background paste handles the image normally.
  const idlePaste = ocrHarness.dispatchDocumentEvent('paste', {
    target: ocrHarness.document.body,
    clipboardData: imageClipboard('idle.png'),
  });
  assert.equal(idlePaste.event.defaultPrevented, true, 'idle image paste is handled normally');
  assert.equal(idlePaste.results.length, 1);
  await idlePaste.results[0];
  ocrHarness.render();
  assert.equal(ocrFetchCount, 2);
  assert.equal(
    ocrHarness.findAllByTag('textarea')[0].props.value,
    '第一张识别\n第二张识别',
    'idle background paste appends the recognized text',
  );

  // 3. While a generation request is in flight, an image paste is also left alone.
  let releaseGenerate;
  const genHarness = readyToSubmit(boot({
    execute: () => new Promise((resolve) => { releaseGenerate = resolve; }),
  }));
  const genPending = genHarness.clickByClass('ypm-reply-submit');
  genHarness.render();
  const genPage = genHarness.byClass('ypm-reply-page');
  let genPrevented = 0;
  const genResult = genPage.props.onPaste({
    target: genPage,
    clipboardData: imageClipboard('during-generate.png'),
    preventDefault() {
      genPrevented += 1;
    },
  });
  assert.equal(genResult, undefined);
  assert.equal(genPrevented, 0, 'image paste during generation is not swallowed');
  assert.equal(genHarness.fileReader.reads.length, 0, 'no image read while generating');
  assert.equal(genHarness.fetchCalls.length, 0, 'no OCR request while generating');
  releaseGenerate(successResponse());
  await genPending;
  genHarness.render();
  assert.ok(genHarness.byClass('ypm-reply-result-text'));
});

test('remote: false makes generation fall back to relative HTTP even when a session is active', async () => {
  const httpCalls = [];
  const harness = boot({
    remote: false,
    fetch: async (url, init) => {
      httpCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: SUCCESS_REPLY };
        },
      };
    },
  });
  assert.equal(harness.context.remote, undefined);
  readyToSubmit(harness, '王哥，你抽空弄一下');
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(httpCalls.length, 1);
  assert.equal(httpCalls[0].url, 'ypm-reply-api/generate');
  assert.equal(httpCalls[0].init.method, 'POST');
  assert.equal(normalizeText(harness.byClass('ypm-reply-result-text').props.children), SUCCESS_REPLY);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
});

test('commands: false falls back to HTTP generation instead of treating the host as command-capable', async () => {
  const httpCalls = [];
  const harness = boot({
    commands: false,
    fetch: async (url, init) => {
      httpCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: SUCCESS_REPLY };
        },
      };
    },
  });
  assert.ok(harness.context.remote);
  assert.equal(harness.context.remote.commands, undefined);
  readyToSubmit(harness, '王哥，你抽空弄一下');
  await harness.clickByClass('ypm-reply-submit');
  harness.render();
  assert.equal(httpCalls.length, 1);
  assert.equal(httpCalls[0].url, 'ypm-reply-api/generate');
  assert.equal(normalizeText(harness.byClass('ypm-reply-result-text').props.children), SUCCESS_REPLY);
  assert.equal(harness.byClass('ypm-reply-error'), undefined);
});

test('layout: false keeps Back and Escape safe no-ops without closing through a missing service', () => {
  const harness = boot({ layout: false });
  assert.equal(harness.context.layout, undefined);
  assert.doesNotThrow(() => harness.clickByClass('ypm-reply-back'));
  assert.doesNotThrow(() => harness.clickByClass('ypm-reply-back'));
  harness.setDraft('草稿');
  const page = harness.byClass('ypm-reply-page');
  assert.doesNotThrow(() => harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: page }));
  assert.deepEqual(harness.selectPanelCalls, []);
  assert.equal(harness.findAllByTag('textarea')[0].props.value, '草稿');
});

test('fetch: false turns both generation and OCR into visible errors while keeping the form usable', async () => {
  const genHarness = boot({ fetch: false, commands: false });
  readyToSubmit(genHarness, '王哥，你抽空弄一下');
  await genHarness.clickByClass('ypm-reply-submit');
  genHarness.render();
  assert.equal(genHarness.fetchCalls.length, 0);
  assert.equal(genHarness.byClass('ypm-reply-result-text'), undefined);
  const genAlert = genHarness.byClass('ypm-reply-error');
  assert.ok(genAlert);
  assert.equal(normalizeText(genAlert.props.children), '这次没生成成功\n请求失败，请重试。');
  assert.equal(genHarness.byClass('ypm-reply-submit').props.disabled, false, 'form stays usable for retry');

  const ocrHarness = boot({ fetch: false });
  await ocrHarness.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'offline.png' })], value: '' },
  });
  ocrHarness.render();
  assert.equal(ocrHarness.fetchCalls.length, 0);
  assert.equal(
    normalizeText(ocrHarness.byClass('ypm-reply-ocr-error').props.children),
    '图片识别失败，请重试或手动输入。',
  );
  assert.equal(ocrHarness.byClass('ypm-reply-ocr-cancel'), undefined);
  assert.ok(ocrHarness.byClass('ypm-reply-preview-img'));
  assert.equal(
    ocrHarness.byClass('ypm-reply-submit').props.disabled,
    true,
    'an empty draft stays disabled after OCR fails until the user types',
  );
  ocrHarness.setDraft('手动输入原话');
  assert.equal(ocrHarness.byClass('ypm-reply-submit').props.disabled, false, 'form stays usable after OCR fallback');
});

test('while generating or recognizing, the page drag handlers consume drops inside the locked dropzone without starting OCR', async () => {
  const uriTransfer = () => ({
    types: ['text/uri-list'],
    files: [],
    items: [{ kind: 'string', type: 'text/uri-list' }],
    getData: () => 'https://example.invalid/',
  });
  const dispatch = (harness, handlerName, target, dataTransfer) => {
    let prevented = 0;
    const event = { target, dataTransfer, preventDefault() { prevented += 1; } };
    harness.byClass('ypm-reply-page').props[handlerName](event);
    return prevented;
  };

  // 1. Generating: the textarea is disabled, so the document-level listeners
  // must consume URI drags/drops inside the dropzone as well.
  let releaseGeneration;
  const generating = boot({
    execute: () => new Promise((resolve) => { releaseGeneration = resolve; }),
  });
  readyToSubmit(generating, '原话');
  const pendingGeneration = generating.clickByClass('ypm-reply-submit');
  generating.render();
  const generatingTextarea = generating.findAllByTag('textarea')[0];
  assert.equal(generatingTextarea.props.disabled, true);
  assert.ok(dispatch(generating, 'onDragOver', generatingTextarea, uriTransfer()) >= 1,
    'locked generating dragover inside the dropzone is prevented');
  assert.ok(dispatch(generating, 'onDrop', generatingTextarea, uriTransfer()) >= 1,
    'locked generating drop inside the dropzone is prevented');
  assert.equal(generating.fetchCalls.length, 0, 'URI drops never start OCR');
  releaseGeneration(successResponse());
  await pendingGeneration;
  generating.render();

  // 2. OCR busy: same guard; an image dropped on the still-disabled textarea
  // must not start a second OCR request.
  let releaseOcr;
  const recognizing = boot({
    fetch: () => new Promise((resolve) => { releaseOcr = resolve; }),
  });
  const pendingOcr = recognizing.byClass('ypm-reply-file-input').props.onChange({
    target: { files: [fakeImageFile({ name: 'busy-drop.png' })], value: '' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  recognizing.render();
  const recognizingTextarea = recognizing.findAllByTag('textarea')[0];
  assert.equal(recognizingTextarea.props.disabled, true);
  assert.equal(recognizing.fetchCalls.length, 1);
  assert.ok(dispatch(recognizing, 'onDragOver', recognizingTextarea, uriTransfer()) >= 1);
  assert.ok(dispatch(recognizing, 'onDrop', recognizingTextarea, {
    types: ['Files'], files: [fakeImageFile({ name: 'second.png' })],
  }) >= 1);
  assert.equal(recognizing.fetchCalls.length, 1, 'busy drop is consumed without starting another OCR');
  releaseOcr({
    ok: true,
    status: 200,
    async json() { return { ok: true, text: '识别结果', engine: 'vision' }; },
  });
  await pendingOcr;
  recognizing.render();
});

test('the client harness preserves selectCalls and resets focus to body when a focused host disappears or unmounts', () => {
  const harness = boot();
  const firstTextarea = harness.findAllByTag('textarea')[0];
  firstTextarea.select();
  firstTextarea.focus();
  assert.equal(firstTextarea.selectCalls, 1);

  harness.render();
  const secondTextarea = harness.findAllByTag('textarea')[0];
  assert.notEqual(secondTextarea, firstTextarea);
  assert.equal(secondTextarea.selectCalls, 1, 'selection count survives replacement without becoming NaN');
  assert.equal(secondTextarea.focusCalls, firstTextarea.focusCalls);
  assert.equal(harness.document.activeElement, secondTextarea);

  harness.byClass('ypm-reply-dropzone').props.onDragOver({
    preventDefault() {},
    dataTransfer: { files: [fakeImageFile()], types: ['Files'] },
  });
  harness.render();
  const banner = harness.byClass('ypm-reply-drop-banner');
  assert.ok(banner);
  banner.focus();
  harness.byClass('ypm-reply-dropzone').props.onDragLeave({
    currentTarget: harness.byClass('ypm-reply-dropzone'),
    relatedTarget: null,
  });
  harness.render();
  assert.equal(harness.byClass('ypm-reply-drop-banner'), undefined);
  assert.equal(
    harness.document.activeElement,
    harness.document.body,
    'a focused host that disappears without a replacement hands focus back to body',
  );

  const leaving = boot();
  assert.equal(leaving.document.activeElement, leaving.byClass('ypm-reply-page'));
  leaving.unmount();
  assert.equal(leaving.document.activeElement, leaving.document.body, 'unmount clears focus owned by the harness');
});

test('image paste while focused on non-text controls (select, checkbox, file, button) triggers OCR while text-editing controls keep native paste', async () => {
  const nonTextTargets = [
    {
      name: 'in-page select',
      target: (harness) => harness.findAllByTag('select')[0],
    },
    {
      name: 'in-page file input',
      target: (harness) => harness.byClass('ypm-reply-file-input'),
    },
    {
      name: 'in-page checkbox input',
      target: () => ({
        tagName: 'INPUT',
        type: 'checkbox',
        isContentEditable: false,
        closest: () => null,
      }),
    },
    {
      name: 'in-page button input',
      target: () => ({
        tagName: 'INPUT',
        type: 'button',
        isContentEditable: false,
        closest: () => null,
      }),
    },
    {
      name: 'child inside a non-text input ancestor',
      target: () => ({
        tagName: 'SPAN',
        isContentEditable: false,
        closest(selector) {
          return selector === 'input'
            ? { tagName: 'INPUT', type: 'checkbox', isContentEditable: false }
            : null;
        },
      }),
    },
  ];

  for (const entry of nonTextTargets) {
    const harness = boot({
      fetch: async () => ({
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: `来自${entry.name}的截图文字`, engine: 'vision' };
        },
      }),
    });
    const page = harness.byClass('ypm-reply-page');
    const target = entry.target(harness);
    let prevented = 0;
    const pending = page.props.onPaste({
      target,
      clipboardData: imageClipboard(`${entry.name}.png`),
      preventDefault() { prevented += 1; },
    });
    assert.equal(prevented, 1, `${entry.name}: paste must be handled for OCR`);
    await pending;
    harness.render();
    assert.equal(harness.fetchCalls.length, 1, `${entry.name}: OCR request sent`);
    assert.equal(
      harness.findAllByTag('textarea')[0].props.value,
      `来自${entry.name}的截图文字`,
      `${entry.name}: OCR text inserted into draft`,
    );
  }

  // Text-editing targets still keep native paste untouched.
  const editableTargets = [
    { name: 'textarea', target: (harness) => harness.findAllByTag('textarea')[0] },
    { name: 'text input', target: () => ({ tagName: 'INPUT', type: 'text', isContentEditable: false }) },
    { name: 'search input', target: () => ({ tagName: 'INPUT', type: 'search', isContentEditable: false }) },
    { name: 'default-type input', target: () => ({ tagName: 'INPUT', isContentEditable: false }) },
    {
      name: 'child inside text input ancestor',
      target: () => ({
        tagName: 'SPAN',
        isContentEditable: false,
        closest(selector) {
          return selector === 'input'
            ? { tagName: 'INPUT', type: 'text', isContentEditable: false }
            : null;
        },
      }),
    },
    { name: 'contenteditable element', target: () => ({ tagName: 'DIV', isContentEditable: true }) },
    {
      name: 'child inside contenteditable ancestor',
      target: () => ({
        tagName: 'SPAN',
        isContentEditable: false,
        closest(selector) {
          return selector.includes('[contenteditable="true"]')
            ? { tagName: 'DIV', isContentEditable: true }
            : null;
        },
      }),
    },
  ];

  for (const entry of editableTargets) {
    const harness = boot();
    const page = harness.byClass('ypm-reply-page');
    let prevented = 0;
    const outcome = page.props.onPaste({
      target: entry.target(harness),
      clipboardData: imageClipboard('editable.png'),
      preventDefault() { prevented += 1; },
    });
    assert.equal(outcome, undefined, `${entry.name}: page paste ignores editable target`);
    assert.equal(prevented, 0, `${entry.name}: native paste stays untouched`);
    assert.equal(harness.fetchCalls.length, 0, `${entry.name}: no OCR started`);
  }

  // External host controls keep existing document-level paste semantics:
  // external text inputs keep native paste, while external non-text buttons
  // route pasted images to OCR.
  const externalHarness = boot({
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, text: '外部按钮粘贴识别', engine: 'vision' };
      },
    }),
  });
  const externalSearch = { tagName: 'INPUT', type: 'search', isContentEditable: false };
  const externalSearchPaste = externalHarness.dispatchDocumentEvent('paste', {
    target: externalSearch,
    clipboardData: imageClipboard('external-search.png'),
  });
  assert.equal(externalSearchPaste.event.defaultPrevented, false);
  assert.equal(externalHarness.fetchCalls.length, 0);

  const externalButton = externalHarness.document.createElement('button');
  const externalButtonPaste = externalHarness.dispatchDocumentEvent('paste', {
    target: externalButton,
    clipboardData: imageClipboard('external-button.png'),
  });
  assert.equal(externalButtonPaste.event.defaultPrevented, true);
  await externalButtonPaste.results[0];
  externalHarness.render();
  assert.equal(externalHarness.fetchCalls.length, 1);
  assert.equal(externalHarness.findAllByTag('textarea')[0].props.value, '外部按钮粘贴识别');
});

test('document paste and keydown listeners stay registered once across draft edits while reading fresh state', async () => {
  const harness = boot({
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, text: '稳定监听识别文字', engine: 'vision' };
      },
    }),
  });
  const initialPaste = harness.listenerEntries.get('paste')?.[0]?.handler;
  const initialKeyDown = harness.listenerEntries.get('keydown')?.[0]?.handler;
  assert.equal(typeof initialPaste, 'function');
  assert.equal(typeof initialKeyDown, 'function');

  let added = 0;
  let removed = 0;
  const origAdd = harness.document.addEventListener.bind(harness.document);
  const origRemove = harness.document.removeEventListener.bind(harness.document);
  harness.document.addEventListener = (type, handler, opts) => {
    if (type === 'paste' || type === 'keydown') added += 1;
    return origAdd(type, handler, opts);
  };
  harness.document.removeEventListener = (type, handler, opts) => {
    if (type === 'paste' || type === 'keydown') removed += 1;
    return origRemove(type, handler, opts);
  };

  // Typing repeatedly and re-rendering must not tear down and re-add listeners.
  harness.setDraft('第');
  harness.setDraft('第一');
  harness.setDraft('第一段草稿');
  harness.render();
  assert.equal(added, 0, 'typing must not re-add document paste/keydown listeners');
  assert.equal(removed, 0, 'typing must not remove document paste/keydown listeners');
  assert.equal(harness.listenerEntries.get('paste')?.[0]?.handler, initialPaste);
  assert.equal(harness.listenerEntries.get('keydown')?.[0]?.handler, initialKeyDown);

  // Even without re-binding listeners, Escape still sees the non-empty draft.
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: harness.byClass('ypm-reply-page') });
  assert.deepEqual(harness.selectPanelCalls, [], 'Escape keeps non-empty draft via latest state ref');

  // Clearing the draft restores Escape-to-leave without re-binding listeners.
  harness.setDraft('');
  assert.equal(added, 0);
  assert.equal(removed, 0);
  harness.selectPanelCalls.length = 0;
  harness.dispatchDocumentEvent('keydown', { key: 'Escape', target: harness.byClass('ypm-reply-page') });
  assert.deepEqual(harness.selectPanelCalls, [null], 'Escape leaves once draft is cleared');

  // Language switch updates t() used by document-level paste without re-binding.
  harness.render({ language: 'en' });
  assert.equal(added, 0);
  assert.equal(removed, 0);
  const { event, results } = harness.dispatchDocumentEvent('paste', {
    target: harness.document.body,
    clipboardData: imageClipboard('lang-switch.png'),
  });
  assert.equal(event.defaultPrevented, true);
  await results[0];
  harness.render();
  assert.equal(
    normalizeText(harness.byClass('ypm-reply-ocr-status').props.children),
    'Recognized by vision model. Edit if needed, then generate.',
  );

  // StrictMode replay re-registers cleanly to 1 listener per type, and unmount removes all.
  harness.replayEffectsLikeStrictMode();
  assert.equal(harness.listeners.get('paste')?.size ?? 0, 1);
  assert.equal(harness.listeners.get('keydown')?.size ?? 0, 1);
  assert.equal(harness.listenerEntries.get('paste')?.[0]?.capture, true);
  assert.equal(harness.listenerEntries.get('keydown')?.[0]?.capture, false);

  harness.unmount();
  assert.equal(harness.listeners.get('paste')?.size ?? 0, 0);
  assert.equal(harness.listeners.get('keydown')?.size ?? 0, 0);
});
