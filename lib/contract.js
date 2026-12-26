/**
 * Pure input/output contract for the dsh-ypm-reply command.
 *
 * The floating window is the only intended producer of the JSON payload.
 * This module rejects every missing, malformed, or out-of-range choice
 * instead of applying defaults; F-11 requires the three choices to be made
 * explicitly for every request.
 */

// Keep this value in sync with client.js (the browser bundle cannot import
// this module). test/client.test.js asserts that the two constants agree.
export const MAX_INPUT_CHARS = 20_000;
export const REPLY_MARKER = '【可发】';

export const EFFORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'low' }),
  Object.freeze({ value: 'high' }),
]);

export const OCCASION_OPTIONS = Object.freeze([
  Object.freeze({ value: 'group', label: '群聊' }),
  Object.freeze({ value: 'private', label: '私聊' }),
]);

export const TARGET_OPTIONS = Object.freeze([
  Object.freeze({ value: 'A', label: 'A 隐晦点题' }),
  Object.freeze({ value: 'B', label: 'B 礼貌推掉' }),
  Object.freeze({ value: 'C', label: 'C 拖一下' }),
  Object.freeze({ value: 'D', label: 'D 改范围' }),
  Object.freeze({ value: 'E', label: 'E 要资源' }),
]);

// Match the contract marker as a standalone line, including when it is
// interpolated from a constant whose metacharacters must stay literal.
const REPLY_MARKER_LINE = new RegExp(
  `^${REPLY_MARKER.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}[ \\t\\u00A0\\u3000]*$`,
  'mu',
);
const EFFORTS = new Set(EFFORT_OPTIONS.map(option => option.value));
const OCCASIONS = new Set(OCCASION_OPTIONS.map(option => option.value));
const TARGETS = new Set(TARGET_OPTIONS.map(option => option.value));
const NEED_SELECTION = '请在浮窗中选齐三项并填写原话后再生成。';
const TEXT_TOO_LONG = `原话太长了（最多 ${MAX_INPUT_CHARS} 字），请截取要回复的那一段。`;
const NEED_TEXT = '请先填写要回复的原话或转述。';

export function isEffort(value) {
  return EFFORTS.has(value);
}

export class PluginInputError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PluginInputError';
    this.code = code;
  }
}

export class PluginFormatError extends Error {
  constructor(message = '模型返回的内容不是可用的回函，请再试一次。') {
    super(message);
    this.name = 'PluginFormatError';
    this.code = 'INVALID_REPLY';
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Parse the raw text following `/ypm-reply`.
 *
 * @param {string} rawInput
 * @returns {{effort: 'low' | 'high'; occasion: 'group' | 'private'; target: 'A' | 'B' | 'C' | 'D' | 'E'; text: string}}
 */
export function parseGeneratePayload(rawInput) {
  if (typeof rawInput !== 'string') {
    throw new PluginInputError('BAD_PAYLOAD', NEED_SELECTION);
  }
  // A code point can use two UTF-16 code units and each unit can expand to six
  // characters under \uXXXX escaping. Reject absurd inputs before parsing so
  // a huge string is never materialised here.
  if (rawInput.length > MAX_INPUT_CHARS * 12 + 1024) {
    throw new PluginInputError('TEXT_TOO_LONG', TEXT_TOO_LONG);
  }

  let payload;
  try {
    payload = JSON.parse(rawInput.trim());
  } catch {
    throw new PluginInputError('BAD_PAYLOAD', NEED_SELECTION);
  }
  if (!isPlainObject(payload)) {
    throw new PluginInputError('BAD_PAYLOAD', NEED_SELECTION);
  }

  if (!EFFORTS.has(payload.effort)) {
    throw new PluginInputError('BAD_EFFORT', '推理档只能选择 low 或 high。');
  }
  if (!OCCASIONS.has(payload.occasion)) {
    throw new PluginInputError('BAD_OCCASION', '发送场合只能选择群聊或私聊。');
  }
  if (!TARGETS.has(payload.target)) {
    throw new PluginInputError('BAD_TARGET', '目标只能选择 A–E 之一。');
  }
  if (typeof payload.text !== 'string') {
    throw new PluginInputError('BAD_TEXT', NEED_TEXT);
  }

  const text = payload.text.replace(/\r\n?/g, '\n').trim();
  if (text.length === 0) {
    throw new PluginInputError('EMPTY_TEXT', NEED_TEXT);
  }
  // A cheap UTF-16 upper bound rejects multi-megabyte input before the
  // code-point array is allocated. A code point needs at most two code units.
  if (text.length > MAX_INPUT_CHARS * 2 || [...text].length > MAX_INPUT_CHARS) {
    throw new PluginInputError('TEXT_TOO_LONG', TEXT_TOO_LONG);
  }

  return { effort: payload.effort, occasion: payload.occasion, target: payload.target, text };
}

/**
 * Turn the model's raw text into the response shown in the floating window.
 * Only strip transport wrappers (outer whitespace, a Markdown fence, or a
 * preamble before the first contract marker); do not rewrite the reply itself.
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizeReply(raw) {
  if (typeof raw !== 'string') throw new PluginFormatError();

  let text = raw.replace(/\r\n?/g, '\n').trim();
  const start = REPLY_MARKER_LINE.exec(text);
  if (start === null) throw new PluginFormatError();
  text = text.slice(start.index).trim();

  // Slicing at the first contract marker above already discarded any opening
  // fence or preamble before the marker. Models may also wrap only the body
  // (or every block) in fences, sometimes with indentation or without a
  // closing fence. Walk every contract block, remove fence lines, and drop a
  // trailing non-contract postscript after a closing fence.
  const lines = text.split('\n');
  const isFenceLine = (line) => /^```[^`]*$/u.test(line.trim());
  const isBlockStart = (line) =>
    /^(?:【[^】\n]+】|——\s|彩蛋[·•]|说明[:：])/u.test(line.trim());
  const nextContent = (from) => {
    let index = from;
    while (index < lines.length && lines[index].trim() === '') index += 1;
    return index === lines.length ? -1 : index;
  };
  const firstBodyLine = lines.findIndex((line, index) => index > 0 && line.trim() !== '');
  const firstIsFence = firstBodyLine > 0 && isFenceLine(lines[firstBodyLine]);
  let insideFence = false;
  let hasBodyContent = false;
  let dropFrom = -1;
  for (let index = 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (isFenceLine(trimmed)) {
      if (!insideFence && hasBodyContent) {
        // A closing fence after body text ends the wrapper unless the next
        // non-empty line starts another contract block.
        const next = nextContent(index + 1);
        if (next !== -1 && !isBlockStart(lines[next])) {
          dropFrom = index;
          break;
        }
        hasBodyContent = false;
        continue;
      }
      insideFence = !insideFence;
      if (!insideFence) {
        const next = nextContent(index + 1);
        if (next !== -1 && !isBlockStart(lines[next])) {
          dropFrom = index;
          break;
        }
        hasBodyContent = false;
      }
      continue;
    }
    if (trimmed === '') continue;
    hasBodyContent = !isBlockStart(lines[index]);
  }
  const keptLines = (dropFrom === -1 ? lines : lines.slice(0, dropFrom))
    .filter((line) => !isFenceLine(line));
  // Blank lines between the marker and a body-only opening fence are wrapper
  // spacing, not reply content. Blank lines between later blocks stay.
  const finalLines = firstIsFence
    ? [keptLines[0], ...keptLines.slice(firstBodyLine)]
    : keptLines;
  text = finalLines.join('\n').trim();
  if (text.length <= REPLY_MARKER.length) {
    throw new PluginFormatError();
  }
  return text;
}
