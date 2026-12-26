import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EFFORT_OPTIONS,
  MAX_INPUT_CHARS,
  OCCASION_OPTIONS,
  PluginFormatError,
  PluginInputError,
  REPLY_MARKER,
  TARGET_OPTIONS,
  isEffort,
  normalizeReply,
  parseGeneratePayload,
} from '../lib/contract.js';

const BASE = {
  effort: 'low',
  occasion: 'group',
  target: 'A',
  text: '王哥让我抽空处理一下',
};

function parse(overrides = {}) {
  return JSON.stringify({ ...BASE, ...overrides });
}

test('the three option lists expose only the approved values', () => {
  assert.deepEqual(EFFORT_OPTIONS.map(option => option.value), ['low', 'high']);
  assert.deepEqual(OCCASION_OPTIONS.map(option => option.value), ['group', 'private']);
  assert.deepEqual(TARGET_OPTIONS.map(option => option.value), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(MAX_INPUT_CHARS, 20_000);
});

test('parseGeneratePayload accepts every combination of approved choices', () => {
  for (const effort of ['low', 'high']) {
    for (const occasion of ['group', 'private']) {
      for (const target of ['A', 'B', 'C', 'D', 'E']) {
        assert.deepEqual(
          parseGeneratePayload(parse({ effort, occasion, target })),
          { effort, occasion, target, text: BASE.text },
        );
      }
    }
  }
});

test('parseGeneratePayload trims text and normalises line endings', () => {
  const raw = JSON.stringify({ ...BASE, text: '  第一行\r\n第二行\r第三行  ' });
  assert.deepEqual(parseGeneratePayload(raw), {
    ...BASE,
    text: '第一行\n第二行\n第三行',
  });
});

test('parseGeneratePayload ignores unknown fields and returns only contract fields', () => {
  const parsed = parseGeneratePayload(parse({ extra: true, occasion: 'group' }));
  assert.deepEqual(Object.keys(parsed).sort(), ['effort', 'occasion', 'target', 'text']);
});

test('parseGeneratePayload rejects a raw input that is not a JSON object', () => {
  const cases = ['', 'not json', 'null', '[]', '"text"', '42'];
  for (const raw of cases) {
    assert.throws(
      () => parseGeneratePayload(raw),
      error => error instanceof PluginInputError && error.code === 'BAD_PAYLOAD',
      raw,
    );
  }
  for (const raw of [undefined, null, 42, {}]) {
    assert.throws(
      () => parseGeneratePayload(raw),
      error => error instanceof PluginInputError && error.code === 'BAD_PAYLOAD',
    );
  }
});

test('parseGeneratePayload rejects an oversized raw payload before JSON parsing', () => {
  assert.throws(
    () => parseGeneratePayload('x'.repeat(MAX_INPUT_CHARS * 12 + 1025)),
    error => error instanceof PluginInputError && error.code === 'TEXT_TOO_LONG',
  );
});

test('parseGeneratePayload accepts a full-length astral text when every code unit is escaped', () => {
  const limit = '🙂'.repeat(MAX_INPUT_CHARS);
  const raw = parse({ text: limit }).replace(/[\u007F-\uFFFF]/g, character => (
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  ));
  assert.ok(raw.length > MAX_INPUT_CHARS * 6 + 1024, 'the fixture must exceed the old pre-check');
  assert.equal(parseGeneratePayload(raw).text, limit);
});

test('parseGeneratePayload rejects missing or non-approved reasoning efforts', () => {
  for (const effort of [undefined, null, '', 'medium', 'max', 'LOW', ' high ', 'minimal']) {
    assert.throws(
      () => parseGeneratePayload(JSON.stringify({ ...BASE, effort })),
      error => error instanceof PluginInputError && error.code === 'BAD_EFFORT',
      String(effort),
    );
  }
});

test('parseGeneratePayload rejects missing or non-approved occasions', () => {
  for (const occasion of [undefined, null, '', 'dm', 'team', 'GROUP', ' group ']) {
    assert.throws(
      () => parseGeneratePayload(JSON.stringify({ ...BASE, occasion })),
      error => error instanceof PluginInputError && error.code === 'BAD_OCCASION',
      String(occasion),
    );
  }
});

test('parseGeneratePayload rejects missing or non-approved targets', () => {
  for (const target of [undefined, null, '', 'F', 'a', '0', 'A ', 'A 隐晦点题']) {
    assert.throws(
      () => parseGeneratePayload(JSON.stringify({ ...BASE, target })),
      error => error instanceof PluginInputError && error.code === 'BAD_TARGET',
      String(target),
    );
  }
});

test('parseGeneratePayload rejects missing or empty text', () => {
  for (const text of [undefined, null, 42, ['text'], '', ' \r\n\t ']) {
    assert.throws(
      () => parseGeneratePayload(JSON.stringify({ ...BASE, text })),
      error => error instanceof PluginInputError
        && (error.code === 'BAD_TEXT' || error.code === 'EMPTY_TEXT'),
      String(text),
    );
  }
});

test('parseGeneratePayload counts Unicode code points at the input limit', () => {
  const limit = '🙂'.repeat(MAX_INPUT_CHARS);
  assert.equal(parseGeneratePayload(parse({ text: limit })).text, limit);
  assert.throws(
    () => parseGeneratePayload(parse({ text: `${limit}多` })),
    error => error instanceof PluginInputError && error.code === 'TEXT_TOO_LONG',
  );
});

test('normalizeReply preserves a reply without wrappers', () => {
  const reply = '【可发】\n王哥，我这边先核对排期，今天下班前给您回音。\n\n【短版】\n我先核对排期，下班前回您。';
  assert.equal(normalizeReply(reply), reply);
});

test('normalizeReply removes surrounding whitespace and normalises line endings', () => {
  assert.equal(
    normalizeReply('  \r\n【可发】\r\n第一句。\r\n第二句。  \r\n'),
    '【可发】\n第一句。\n第二句。',
  );
});

test('normalizeReply drops a short preamble before the first contract marker', () => {
  assert.equal(
    normalizeReply('下面是按格式给出的回函。\n\n【可发】\n您好，我确认一下排期。'),
    '【可发】\n您好，我确认一下排期。',
  );
});

test('normalizeReply ignores a marker mentioned inside a preamble line', () => {
  assert.equal(
    normalizeReply('格式说明：请以【可发】这个标记开头。\n\n【可发】\n您好，我确认一下排期。'),
    '【可发】\n您好，我确认一下排期。',
  );
  assert.throws(
    () => normalizeReply('格式说明：请以【可发】这个标记开头。'),
    error => error instanceof PluginFormatError && error.code === 'INVALID_REPLY',
  );
});

test('normalizeReply only accepts the marker as a standalone line', () => {
  const raw = [
    '【可发】是规定的开头标记，下面是正式回函。',
    '说明写完了。',
    '',
    '【可发】',
    '您好，我确认一下排期。',
  ].join('\n');
  assert.equal(normalizeReply(raw), '【可发】\n您好，我确认一下排期。');
  assert.equal(normalizeReply('前言\n【可发】  \n您好，我确认一下排期。'), '【可发】  \n您好，我确认一下排期。');
});

test('the marker accepts non-ASCII horizontal whitespace and effort checks reject inherited names', () => {
  for (const whitespace of ['\u00A0', '\u3000']) {
    assert.equal(
      normalizeReply(`${REPLY_MARKER}${whitespace}\n您好，我确认一下排期。`),
      `${REPLY_MARKER}${whitespace}\n您好，我确认一下排期。`,
    );
  }
  assert.equal(isEffort('low'), true);
  assert.equal(isEffort('high'), true);
  assert.equal(isEffort('max'), false);
  assert.equal(isEffort('toString'), false);
});

test('normalizeReply strips a Markdown fence around the reply', () => {
  assert.equal(
    normalizeReply('```markdown\n前言\n【可发】\n您好，我确认一下排期。\n```'),
    '【可发】\n您好，我确认一下排期。',
  );
  assert.equal(
    normalizeReply('```\n【可发】\n您好，我确认一下排期。\n```'),
    '【可发】\n您好，我确认一下排期。',
  );
  assert.equal(
    normalizeReply('```\n【可发】\n您好，我确认一下排期。\n```\n以上，请查收。'),
    '【可发】\n您好，我确认一下排期。',
  );
  assert.equal(
    normalizeReply('【可发】\n您好，我确认一下排期。\n```   \n以上，请查收。'),
    '【可发】\n您好，我确认一下排期。',
  );
});

test('normalizeReply strips a Markdown fence placed after the marker', () => {
  assert.equal(
    normalizeReply('【可发】\n```\n您好，我确认一下排期。\n```'),
    '【可发】\n您好，我确认一下排期。',
  );
  assert.equal(
    normalizeReply('【可发】\n```markdown\n您好，我确认一下排期。\n```'),
    '【可发】\n您好，我确认一下排期。',
  );
  assert.equal(
    normalizeReply('【可发】\n\n```markdown\n您好，我确认一下排期。\n```\n以上，请查收。'),
    '【可发】\n您好，我确认一下排期。',
  );
});

test('normalizeReply keeps contract blocks that continue after a fence', () => {
  const raw = [
    '```markdown',
    '【可发】',
    '主稿',
    '```',
    '',
    '【短版】',
    '短稿',
    '',
    '—— H-05 反问把球踢回',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    '【可发】\n主稿\n\n【短版】\n短稿\n\n—— H-05 反问把球踢回',
  );
  assert.equal(
    normalizeReply('【可发】\n```markdown\n主稿\n```\n\n【短版】\n短稿\n\n—— H-05 反问把球踢回'),
    '【可发】\n主稿\n\n【短版】\n短稿\n\n—— H-05 反问把球踢回',
  );
});

test('normalizeReply removes fences around every contract block and tolerates indented fences', () => {
  const raw = [
    '【可发】',
    '```markdown',
    '主稿',
    '```',
    '',
    '【短版】',
    '  ```',
    '短稿',
    '  ```',
    '',
    '【发之前】',
    '  ```text',
    '需确认',
    '  ```',
    '',
    '—— H-05 反问把球踢回',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    '【可发】\n主稿\n\n【短版】\n短稿\n\n【发之前】\n需确认\n\n—— H-05 反问把球踢回',
  );
});

test('normalizeReply removes an opening fence that has no closing fence', () => {
  assert.equal(
    normalizeReply('【可发】\n```markdown\n您好，我确认一下排期。'),
    '【可发】\n您好，我确认一下排期。',
  );
  assert.equal(
    normalizeReply('【可发】\n\n  ```markdown\n您好，我确认一下排期。'),
    '【可发】\n您好，我确认一下排期。',
  );
});

test('normalizeReply drops a trailing orphan closing fence after a later contract block', () => {
  assert.equal(
    normalizeReply('【可发】\n主稿\n\n【短版】\n短稿\n```\n以上，请查收。'),
    '【可发】\n主稿\n\n【短版】\n短稿',
  );
});

test('normalizeReply rejects non-text, missing markers and an empty reply', () => {
  for (const raw of [undefined, null, 42, {}, '这里没有标记', '【可发】', '【可发】\n  ']) {
    assert.throws(
      () => normalizeReply(raw),
      error => error instanceof PluginFormatError && error.code === 'INVALID_REPLY',
      String(raw),
    );
  }
});
