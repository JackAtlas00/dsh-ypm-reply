/**
 * Host-side resources and one-shot model call for dsh-ypm-reply.
 *
 * This module has no DSH imports so the pure parts can be unit-tested with
 * Node's built-in test runner. The plugin entry passes the live LLM runtime
 * and the current agent's model selection into collectReply().
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isEffort,
  isOccasion,
  isTarget,
  normalizeReply,
  PluginFormatError,
} from './contract.js';
import {
  SKILL_NAME,
  assertSkillSections,
  buildSystemPrompt,
  hasEasterEggTrigger,
} from './prompt.js';
import {
  collectTextStream,
  normalizeStreamFailure,
} from './stream.js';

export const SKILLS_DIR = '.agents/skills';
const SKILL_FILE = `${SKILLS_DIR}/ypm_reply_skill.md`;
const REFERENCES_DIR = `${SKILLS_DIR}/ypm-reply-skill/references`;
const REFERENCES = Object.freeze([
  Object.freeze(['card-index.md', '参考：选卡细节（card-index.md）']),
  Object.freeze(['tone-rules.md', '参考：口吻法则（tone-rules.md）']),
  Object.freeze(['guardrails.md', '参考：护栏（guardrails.md）']),
  Object.freeze(['hacker-media.md', '参考：哈克方法卡全文（hacker-media.md）']),
  Object.freeze(['humphrey-crisis.md', '参考：汉弗莱危机方法（humphrey-crisis.md）']),
  Object.freeze(['cases/erp-group.md', '参考：ERP 群聊黄金样例（cases/erp-group.md）']),
]);
const MEMES_FILE = 'memes.md';

// A single inventory for the files embedded by loadAssets(). Tests use it to
// prove that the hand-maintained package.json `files` list cannot drift away.
export const ASSET_FILES = Object.freeze([
  SKILL_FILE,
  ...REFERENCES.map(([file]) => `${REFERENCES_DIR}/${file}`),
  `${REFERENCES_DIR}/${MEMES_FILE}`,
]);

function readUtf8(path) {
  return readFileSync(path, 'utf8').replace(/^\uFEFF/u, '');
}

/**
 * Read a top-level YAML description without assuming it is a one-line scalar.
 * The catalogue only needs a string, so folded blocks and plain continuation
 * lines are joined with spaces; literal blocks keep their line breaks.
 *
 * @param {string} frontmatter
 * @returns {string}
 */
function readSkillDescription(frontmatter) {
  const lines = frontmatter.split(/\r?\n/u);
  const index = lines.findIndex(line => /^description:/u.test(line));
  if (index === -1) return '';
  const raw = lines[index].slice('description:'.length).trim();
  // YAML block headers may carry a chomping indicator (+/-) and/or an
  // explicit indentation indicator (1-9), in either order.
  const blockStyle = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?$/u.test(raw);
  const explicitIndent = /[1-9]/u.exec(raw)?.[0];
  const first = blockStyle ? '' : raw;
  const continuation = [];
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^[ \t]+/u.test(line)) {
      continuation.push(line.trimEnd());
      continue;
    }
    if (line.trim().length === 0) {
      let next = i + 1;
      while (next < lines.length && lines[next].trim().length === 0) next++;
      if (next < lines.length && /^[ \t]+/u.test(lines[next])) {
        continuation.push('');
        continue;
      }
    }
    break;
  }
  const content = first ? [first, ...continuation] : continuation;
  if (blockStyle) {
    const indent = explicitIndent === undefined
      ? (content.find(line => line.trim().length > 0)?.match(/^[ \t]*/u)?.[0].length ?? 0)
      : Number(explicitIndent);
    const stripped = content.map(line => {
      if (line.trim().length === 0) return '';
      let cut = 0;
      while (cut < indent && (line[cut] === ' ' || line[cut] === '\t')) cut += 1;
      return line.slice(cut).trimEnd();
    });
    if (raw.startsWith('|')) return stripped.join('\n').trim();
    // YAML folding joins lines within a paragraph with spaces, while a blank
    // line is a paragraph break. The catalogue only needs the resulting text.
    return stripped
      .join('\n')
      .split(/\n[ \t]*\n+/u)
      .map(paragraph => paragraph.split('\n').map(line => line.trim()).filter(Boolean).join(' '))
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return content.map(line => line.trim()).filter(Boolean).join(' ').trim();
}

/**
 * Read the packaged skill and the references embedded into the one-shot prompt.
 * The plugin's package `files` array includes these exact files.
 *
 * @param {string} [rootDir]
 */
export function loadAssets(rootDir = fileURLToPath(new URL('..', import.meta.url))) {
  const skillPath = join(rootDir, ...SKILL_FILE.split('/'));
  const rawSkill = readUtf8(skillPath);
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(rawSkill);
  const frontmatter = match?.[1] ?? '';
  const skillNamePattern = new RegExp(`^name:\\s*${SKILL_NAME}\\s*$`, 'mu');
  if (match === null || !skillNamePattern.test(frontmatter)) {
    throw new Error(`dsh-ypm-reply: 找不到带有 name: ${SKILL_NAME} 的主 skill`);
  }
  const description = readSkillDescription(frontmatter);
  if (!description) {
    throw new Error('dsh-ypm-reply: 主 skill 缺少 description');
  }
  const skillBody = rawSkill.slice(match[0].length).trim();
  if (skillBody.length === 0) {
    throw new Error('dsh-ypm-reply: 主 skill 正文为空');
  }
  assertSkillSections(skillBody);

  const refsDir = join(rootDir, ...REFERENCES_DIR.split('/'));
  const references = REFERENCES.map(([file, label]) => {
    const content = readUtf8(join(refsDir, ...file.split('/'))).trim();
    if (content.length === 0) throw new Error(`dsh-ypm-reply: 参考文件为空：${file}`);
    return Object.freeze({ label, content });
  });
  const memes = readUtf8(join(refsDir, MEMES_FILE)).trim();
  if (memes.length === 0) throw new Error(`dsh-ypm-reply: 参考文件为空：${MEMES_FILE}`);

  return Object.freeze({
    skillPath,
    skillBody,
    skillDescription: description,
    references: Object.freeze(references),
    memes,
  });
}

class ModelReplyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ModelReplyError';
  }
}

/**
 * Convert a provider failure to a fixed, safe message for the window.
 * Provider messages can echo prompts, URLs or credentials, so they are not
 * rendered. Only a short provider code may be appended to the generic text.
 *
 * @param {object | undefined} failure
 * @param {string} [effort] the validated effort selected for this request
 */
export function describeModelFailure(failure, effort) {
  const rawCode = String(failure?.code ?? '');
  const message = String(failure?.message ?? '');
  // Split camelCase identifiers for classification only. Never build a
  // combined haystack across the code and message fields: words that happen
  // to sit next to each other across that seam are not a causal phrase.
  const splitWords = (value) => String(value ?? '')
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2');
  const codeText = splitWords(rawCode);
  const messageText = splitWords(message);
  const hasStatus = (text, statuses) => {
    const trimmed = String(text ?? '').trim();
    if (statuses.includes(trimmed)) return true;
    const lead = '(?:^|[^a-z0-9])';
    const separators = '[\\s_:=\\/-]*';
    const status = statuses.join('|');
    // Require explicit status wording before a numeric code (or the whole
    // string to be the code). A bare "-403-" inside an id or a "code 4290"
    // suffix is not enough and must not turn into a misleading auth hint.
    const pattern = new RegExp(
      `${lead}(?:`
      + `http(?:\\/\\d+(?:\\.\\d+)?)?(?:[\\s_:=\\/-]+(?:status|error)?${separators})?`
      + `|(?:status(?:[\\s_-]*code)?|err(?:or)?(?:[\\s_-]*code)?|code)${separators}`
      + `)(?:${status})(?![a-z0-9])`,
      'iu',
    );
    return pattern.test(text);
  };
  const hasAuthWords = (text) => /(?:^|[^a-z0-9])(?:auth(?:entication|enticated)?|unauthenticated|(?:un)?authori[sz](?:ation|ed)|api[\s._-]*key|forbidden)(?:[^a-z0-9]|$)/iu.test(text);
  const hasRateWords = (text) => /(?:^|[^a-z0-9])(?:rate[\s._-]*limit(?:ed|ing|s)?|quota|too\s+many\s+requests?|insufficient[\s._-]*quota)(?:[^a-z0-9]|$)/iu.test(text);
  const hasEffortWords = (text) => {
    const guard = '(?<![a-z0-9])';
    const end = '(?![a-z0-9])';
    const subject = '(?:reason(?:ing)?[\\s._-]*effort|effort)';
    const invalid = '(?:invalid|unsupported|not[\\s._-]+support(?:ed)?|does[\\s._-]+not[\\s._-]+support|unknown|not[\\s._-]+available)';
    return new RegExp(
      `${guard}${subject}${end}[^.\\n]{0,48}${guard}${invalid}${end}`
      + `|${guard}${invalid}${end}[^.\\n]{0,48}${guard}${subject}${end}`,
      'iu',
    ).test(text);
  };

  // Classify auth and quota failures first. Numeric codes are accepted only
  // as a whole code or next to explicit HTTP/status/code wording; numbers
  // inside model names and parameters must not produce a misleading hint.
  if (
    hasAuthWords(codeText)
    || hasAuthWords(messageText)
    || hasStatus(codeText, ['401', '403'])
    || hasStatus(rawCode, ['401', '403'])
    || hasStatus(messageText, ['401', '403'])
    || hasStatus(message, ['401', '403'])
  ) {
    return '模型认证失败，请检查 DSH 的模型配置。';
  }
  if (
    hasRateWords(codeText)
    || hasRateWords(messageText)
    || hasStatus(codeText, ['429'])
    || hasStatus(rawCode, ['429'])
    || hasStatus(messageText, ['429'])
    || hasStatus(message, ['429'])
  ) {
    return '模型请求被限流或额度不足，请稍后重试。';
  }
  const bareEffortParameter = /^reason(?:ing)?[\s._-]*effort$/iu.test(rawCode.trim());
  if (bareEffortParameter || hasEffortWords(codeText) || hasEffortWords(messageText)) {
    const selected = isEffort(effort) ? ` ${effort}` : '';
    return `当前模型不支持所选的推理档${selected}，请在 DSH 的模型选择器里换一个支持的模型。`;
  }
  const code = rawCode.trim();
  if (code.length > 0 && code.length <= 60 && /^[A-Za-z0-9_.-]+$/u.test(code)) {
    return `模型调用失败（${code}）。`;
  }
  return '模型调用失败，请稍后重试。';
}

/**
 * Run one reply request with the current session model and the effort chosen
 * in the plugin window. This helper never changes any model/profile setting.
 *
 * @param {object} input
 * @param {{stream: (options: object) => AsyncIterable<object>}} input.llm
 * @param {{provider: string, model: string}} input.model
 * @param {{effort: string, occasion: string, target: string, text: string}} input.payload
 * @param {ReturnType<typeof loadAssets>} input.assets
 * @param {AbortSignal} [input.signal]
 * @returns {Promise<string>}
 */
export async function collectReply({ llm, model, payload, assets, signal }) {
  if (model === undefined || model === null || !model.provider || !model.model) {
    throw new ModelReplyError('当前会话还没有可用模型，请先在 DSH 的模型选择器里选一个。');
  }
  if (signal?.aborted) throw new ModelReplyError('已取消生成。');
  if (
    payload === null
    || typeof payload !== 'object'
    || typeof payload.text !== 'string'
    || payload.text.trim().length === 0
    || !isEffort(payload.effort)
    || !isOccasion(payload.occasion)
    || !isTarget(payload.target)
  ) {
    throw new ModelReplyError('回函请求缺少有效的内容或选项，请重新选择后再试。');
  }
  if (
    assets === null
    || typeof assets !== 'object'
    || typeof assets.skillBody !== 'string'
    || !Array.isArray(assets.references)
    || typeof assets.memes !== 'string'
    || assets.references.some(reference => (
      reference === null
      || typeof reference !== 'object'
      || typeof reference.label !== 'string'
      || typeof reference.content !== 'string'
    ))
  ) {
    throw new ModelReplyError('插件资源不完整，请重新安装完整的插件包。');
  }
  if (typeof llm?.stream !== 'function') {
    throw new ModelReplyError('模型运行时不可用，请检查 DSH 的模型配置后重试。');
  }

  const hasTrigger = hasEasterEggTrigger(payload.text);
  const references = hasTrigger
    ? [...assets.references, Object.freeze({ label: '参考：彩蛋库（memes.md）', content: assets.memes })]
    : [...assets.references];
  const system = buildSystemPrompt({
    skillBody: assets.skillBody,
    references,
    selection: payload,
    hasTrigger,
  });

  let outcome;
  try {
    outcome = await collectTextStream(llm.stream({
      provider: model.provider,
      model: model.model,
      reasoningEffort: payload.effort,
      system,
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: payload.text }],
      }],
      signal,
    }));
  } catch (error) {
    if (signal?.aborted) throw new ModelReplyError('已取消生成。');
    throw new ModelReplyError(describeModelFailure({
      ...normalizeStreamFailure(error),
    }, payload.effort));
  }

  const {
    text,
    finish,
    finishKind,
    failure,
    failureInfo,
    aborted,
  } = outcome;
  if (signal?.aborted) throw new ModelReplyError('已取消生成。');
  if (failure !== undefined) {
    throw new ModelReplyError(describeModelFailure(failureInfo, payload.effort));
  }
  if (aborted) throw new ModelReplyError('已取消生成。');
  if (finishKind === 'missing') throw new ModelReplyError('模型流异常中断，请重试。');
  if (finishKind === 'aborted') throw new ModelReplyError('已取消生成。');
  if (finishKind === 'error') throw new ModelReplyError(describeModelFailure(finish.failure, payload.effort));
  if (finishKind === 'max-tokens') {
    throw new ModelReplyError('模型输出被截断，请重试；若反复出现，请把原话精简后再试。');
  }
  if (finishKind !== 'stop') throw new ModelReplyError('模型没有正常结束，请重试。');

  try {
    return normalizeReply(text);
  } catch (error) {
    if (error instanceof PluginFormatError) throw new ModelReplyError(error.message);
    throw error;
  }
}

export { ModelReplyError };
