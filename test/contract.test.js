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

test('parseGeneratePayload names the page in its selection reminder', () => {
  assert.throws(
    () => parseGeneratePayload('not json'),
    error => error instanceof PluginInputError
      && error.code === 'BAD_PAYLOAD'
      && error.message === '请在「哈克回函」页面中选齐三项并填写原话后再生成。',
  );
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

test('normalizeReply prefers a column-zero marker over an earlier indented example marker', () => {
  const raw = [
    '格式示例：',
    '  【可发】',
    '这是示例正文。',
    '',
    '【可发】',
    '您好，我确认一下排期。',
  ].join('\n');
  assert.equal(normalizeReply(raw), '【可发】\n您好，我确认一下排期。');

  assert.equal(
    normalizeReply('  说明：\n  【可发】\n您好，我确认一下排期。'),
    '【可发】\n您好，我确认一下排期。',
    'a wholly indented reply still falls back to the indented marker',
  );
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

test('normalizeReply only treats contract block headings as section starts when a fence closes a wrapper', () => {
  for (const ending of ['——H-04 抓一个词', '彩蛋：对应 H-05', '说明 : 仅供确认']) {
    const raw = [
      '【可发】',
      '```',
      '您好，我确认一下排期。',
      '```',
      ending,
      '```',
      '以上，请查收。',
    ].join('\n');
    assert.equal(
      normalizeReply(raw),
      ['【可发】', '您好，我确认一下排期。', ending].join('\n'),
      ending,
    );
  }
});

test('normalizeReply keeps an inner quotation fence and drops the wrapper postscript', () => {
  const raw = ['【可发】', '```', '```', '引用', '```', '后记', '```', '以上请查收'].join('\n');
  assert.equal(
    normalizeReply(raw),
    ['【可发】', '```', '引用', '```', '后记'].join('\n'),
  );
});

test('normalizeReply treats a quoted wrapper body as content when dropping its closing fence postscript', () => {
  const raw = ['【可发】', '```', '```', '引用', '```', '```', '以上请查收'].join('\n');
  assert.equal(
    normalizeReply(raw),
    ['【可发】', '```', '引用', '```'].join('\n'),
  );
});

test('normalizeReply keeps a paired fence that quotes text inside one contract block', () => {
  const raw = [
    '【可发】',
    '您好，',
    '```',
    '请先确认这句原话：',
    '“这份材料你抽空弄一下。”',
    '```',
    '确认后我就按排期推进。',
    '',
    '【短版】',
    '我想先确认一下这句话怎么理解。',
    '',
    '—— H-05 反问把球踢回',
  ].join('\n');
  assert.equal(normalizeReply(raw), raw);
});

test('normalizeReply preserves a fenced quotation nested inside a wrapper fence', () => {
  const raw = [
    '【可发】',
    '```',
    '王哥，你发的',
    '```sql',
    'SELECT 1',
    '```',
    '这段我看过了',
    '```',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    [
      '【可发】',
      '王哥，你发的',
      '```sql',
      'SELECT 1',
      '```',
      '这段我看过了',
    ].join('\n'),
  );
});

test('normalizeReply drops empty repeated fence pairs after a reply', () => {
  assert.equal(
    normalizeReply('【可发】\n主稿\n```\n```'),
    '【可发】\n主稿',
  );
  assert.equal(
    normalizeReply('【可发】\n```\n主稿\n```\n```'),
    '【可发】\n主稿',
  );
  assert.equal(
    normalizeReply('【可发】\n主稿\n```\n\n```'),
    '【可发】\n主稿',
  );
});

test('normalizeReply drops commentary after a wrapper block and keeps a fenced later block', () => {
  const raw = [
    '【可发】',
    '```',
    '主稿',
    '```',
    '以上请查收',
    '',
    '【短版】',
    '```',
    '短稿',
    '```',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    '【可发】\n主稿\n\n【短版】\n短稿',
  );
});

test('normalizeReply keeps every contract block that follows commentary after a wrapper block', () => {
  const raw = [
    '【可发】',
    '```',
    '主稿',
    '```',
    '以上请查收',
    '',
    '【短版】',
    '短稿',
    '',
    '【换挡】',
    '换挡一',
    '换挡二',
    '',
    '—— H-05 反问把球踢回',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    [
      '【可发】',
      '主稿',
      '',
      '【短版】',
      '短稿',
      '',
      '【换挡】',
      '换挡一',
      '换挡二',
      '',
      '—— H-05 反问把球踢回',
    ].join('\n'),
  );
});

test('normalizeReply drops commentary after a multi-block wrapper and keeps the next block', () => {
  const raw = [
    '【可发】',
    '```',
    '主稿',
    '',
    '【短版】',
    '短稿',
    '```',
    '以上请查收',
    '',
    '【换挡】',
    '换挡一',
    '换挡二',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    [
      '【可发】',
      '主稿',
      '',
      '【短版】',
      '短稿',
      '',
      '【换挡】',
      '换挡一',
      '换挡二',
    ].join('\n'),
  );
});

test('normalizeReply drops commentary after a body-text orphan fence and keeps later blocks', () => {
  const raw = [
    '【可发】',
    '主稿',
    '```',
    '以上请查收',
    '',
    '【短版】',
    '短稿',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    '【可发】\n主稿\n\n【短版】\n短稿',
  );
});

test('normalizeReply keeps a method note that follows a wrapper postscript', () => {
  const raw = [
    '【可发】',
    '```',
    '主稿',
    '```',
    '以上请查收',
    '',
    '—— H-05 反问把球踢回',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    '【可发】\n主稿\n\n—— H-05 反问把球踢回',
  );
});

test('normalizeReply does not pair a later block wrapper fence as quotation when the opener is empty', () => {
  const raw = [
    '【可发】',
    '```',
    '```',
    '【短版】',
    '短稿',
    '```',
  ].join('\n');
  assert.equal(
    normalizeReply(raw),
    '【可发】\n【短版】\n短稿',
  );
});

test('normalizeReply drops commentary after an empty wrapper and keeps later blocks', () => {
  assert.throws(
    () => normalizeReply(['【可发】', '```', '```', '以上请查收'].join('\n')),
    error => error instanceof PluginFormatError && error.code === 'INVALID_REPLY',
  );
  assert.equal(
    normalizeReply([
      '【可发】',
      '```',
      '```',
      '以上请查收',
      '',
      '【短版】',
      '短稿',
      '',
      '—— H-05 反问把球踢回',
    ].join('\n')),
    [
      '【可发】',
      '【短版】',
      '短稿',
      '',
      '—— H-05 反问把球踢回',
    ].join('\n'),
  );
  assert.equal(
    normalizeReply([
      '【可发】',
      '```',
      '```',
      '以上请查收',
      '【短版】',
      '短稿',
    ].join('\n')),
    '【可发】\n【短版】\n短稿',
  );
  assert.equal(
    normalizeReply([
      '【可发】',
      '主稿',
      '',
      '【短版】',
      '```',
      '```',
      '以上请查收',
    ].join('\n')),
    '【可发】\n主稿\n\n【短版】',
  );
  assert.equal(
    normalizeReply(['【可发】', '```', '```', '—— H-05 反问把球踢回'].join('\n')),
    '【可发】\n—— H-05 反问把球踢回',
  );
  assert.throws(
    () => normalizeReply(['【可发】', '```', '```'].join('\n')),
    error => error instanceof PluginFormatError && error.code === 'INVALID_REPLY',
  );
});

test('normalizeReply keeps a bracket-led body line such as an announcement as body text', () => {
  assert.equal(
    normalizeReply([
      '【可发】',
      '【群公告】明天交报表',
      '```',
      '以上请查收',
    ].join('\n')),
    '【可发】\n【群公告】明天交报表',
  );
  assert.equal(
    normalizeReply([
      '【可发】',
      '```',
      '主稿',
      '```',
      '【群公告】明天交报表',
      '```',
      '以上请查收',
    ].join('\n')),
    '【可发】\n主稿\n【群公告】明天交报表',
  );
});

test('normalizeReply keeps a spaced bracket-led body line as body text', () => {
  assert.equal(
    normalizeReply([
      '【可发】',
      '【群公告】 明天交报表',
      '```',
      '以上请查收',
    ].join('\n')),
    '【可发】\n【群公告】 明天交报表',
  );
  assert.equal(
    normalizeReply([
      '【可发】',
      '```',
      '主稿',
      '```',
      '【群公告】 明天交报表',
      '```',
      '以上请查收',
    ].join('\n')),
    '【可发】\n主稿\n【群公告】 明天交报表',
  );
});

test('normalizeReply still treats a contract heading with trailing whitespace as a heading', () => {
  assert.equal(
    normalizeReply([
      '【可发】',
      '主稿',
      '【短版】   ',
      '```',
      '短稿',
      '```',
    ].join('\n')),
    '【可发】\n主稿\n【短版】   \n短稿',
  );
  assert.equal(
    normalizeReply([
      '【可发】',
      '```',
      '```',
      '【短版】   ',
      '短稿',
      '```',
    ].join('\n')),
    '【可发】\n【短版】   \n短稿',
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
