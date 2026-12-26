import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(
  new URL('../.agents/skills/ypm-reply-skill/scripts/check_reply.mjs', import.meta.url),
);

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

function withFixture(profile, text, callback) {
  const root = mkdtempSync(path.join(tmpdir(), 'ypm-check-'));
  try {
    const profilePath = path.join(root, 'profile.local.md');
    const draftPath = path.join(root, 'draft.txt');
    mkdirSync(root, { recursive: true });
    writeFileSync(profilePath, profile, 'utf8');
    writeFileSync(draftPath, text, 'utf8');
    callback({ profilePath, draftPath });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('check_reply reads numbered banned-word items and ignores placeholder segments', () => {
  withFixture(
    ['## 禁用词', '1. 王先生', '- 〈占位示例：辛苦了、麻烦您了〉'].join('\n'),
    '王先生，请确认一下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 1);
      assert.match(result.stdout, /含禁用词「王先生」/u);
    },
  );
});

test('check_reply does not treat words inside placeholder segments as banned words', () => {
  withFixture(
    ['## 禁用词', '- 〈占位示例：别催了、再等等〉'].join('\n'),
    '别催了，我确认一下排期。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
    },
  );
});

test('check_reply warns when a nonempty banned-word field has no parsed words', () => {
  withFixture(
    ['## 禁用词', '王先生'].join('\n'),
    '好的，我确认一下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, /没解析到具体词语/u);
    },
  );
});

test('check_reply validates an explicit profile before checking an empty draft', () => {
  withFixture('', '', ({ profilePath, draftPath }) => {
    rmSync(profilePath);
    const result = run(['--file', draftPath, '--profile', profilePath]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /找不到个人档/u);
  });
});

test('check_reply does not count a closing ASCII single quote as a new sentence', () => {
  withFixture('', "我问'方便吗？'他说'可以。'", ({ profilePath, draftPath }) => {
    const result = run(['--file', draftPath, '--profile', profilePath]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});

test('a placeholder bullet cannot hide a later banned word', () => {
  withFixture(
    ['## 禁用词', '- 〈占位示例：辛苦了、麻烦您了、随便——按自己的习惯填〉', '- 抽空'].join('\n'),
    '抽空帮我看下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /含禁用词「抽空」/u);
    },
  );
});

test('a mixed placeholder bullet keeps its real banned word', () => {
  withFixture(
    ['## 禁用词', '- 〈占位示例：辛苦了、麻烦您了、随便——按自己的习惯填〉抽空'].join('\n'),
    '抽空帮我看下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /含禁用词「抽空」/u);
    },
  );
});

test('a non-list placeholder line with a colon cannot hide a later banned word', () => {
  withFixture(
    [
      '## 禁用词',
      '〈占位示例：辛苦了、麻烦您了、随便——按自己的习惯填〉',
      '- 抽空',
    ].join('\n'),
    '抽空帮我看下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /含禁用词「抽空」/u);
    },
  );
});

test('banned words split on sentence punctuation and drop wrapping quotes', () => {
  withFixture(
    ['## 禁用词', '- 辛苦了。', '- 「抽空」！'].join('\n'),
    '辛苦了，抽空帮我看下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /含禁用词「辛苦了」/u);
      assert.match(result.stdout, /含禁用词「抽空」/u);
    },
  );
});

test('an inline placeholder value keeps following banned-word bullets active', () => {
  withFixture(
    [
      '- 禁用词：〈占位示例：辛苦了、麻烦您了、随便——按自己的习惯填〉',
      '- 抽空',
    ].join('\n'),
    '抽空帮我看下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /含禁用词「抽空」/u);
    },
  );
});

test('a fully bold banned-word heading opens the bullet list', () => {
  for (const heading of ['**禁用词**', '__禁用词__']) {
    withFixture(
      [heading, '- 抽空'].join('\n'),
      '抽空帮我看下。',
      ({ profilePath, draftPath }) => {
        const result = run(['--file', draftPath, '--profile', profilePath]);
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stdout, /含禁用词「抽空」/u);
      },
    );
  }
});

test('an unparsed line is reported even after a banned word was parsed', () => {
  withFixture(
    ['## 禁用词', '- 抽空', '辛苦了、麻烦您了'].join('\n'),
    '抽空帮我看下。',
    ({ profilePath, draftPath }) => {
      const result = run(['--file', draftPath, '--profile', profilePath]);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /含禁用词「抽空」/u);
      assert.match(result.stderr, /这些行里的词不会生效/u);
    },
  );
});
