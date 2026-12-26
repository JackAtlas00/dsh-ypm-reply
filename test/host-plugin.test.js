import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import * as plugin from '../index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function setup({ model = { provider: 'p', model: 'm', reasoningEffort: 'low' }, chunks, throwInStream } = {}) {
  const effects = [];
  const skills = [];
  const commands = [];
  const warnings = [];
  const streamCalls = [];
  const ctx = {
    effect(fn, label) {
      const cleanup = fn();
      effects.push({ cleanup, label });
      return cleanup;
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
        return (async function* generate() {
          if (throwInStream) throw throwInStream;
          for (const chunk of chunks) yield chunk;
        })();
      },
    },
    logger: {
      warn(...args) {
        warnings.push(args);
      },
    },
  };
  plugin.apply(ctx);
  const command = commands[0];
  const agent = {
    model: {
      current() {
        return model;
      },
    },
  };
  return { effects, skills, commands, command, warnings, streamCalls, agent };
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
  assert.match(command.description, /浮窗/u);
  assert.equal(effects.length, 2);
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
