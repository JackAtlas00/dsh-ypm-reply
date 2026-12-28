/**
 * Pure input/output contract for the dsh-ypm-reply command.
 *
 * The 「哈克回函」 page is the only intended producer of the JSON payload.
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
const REPLY_MARKER_PATTERN = REPLY_MARKER.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const REPLY_MARKER_AT_LINE_START = new RegExp(
  `^${REPLY_MARKER_PATTERN}[ \\t\\u00A0\\u3000]*$`,
  'mu',
);
const REPLY_MARKER_INDENTED = new RegExp(
  `^[ \\t\\u00A0\\u3000]*${REPLY_MARKER_PATTERN}[ \\t\\u00A0\\u3000]*$`,
  'mu',
);
const EFFORTS = new Set(EFFORT_OPTIONS.map(option => option.value));
const OCCASIONS = new Set(OCCASION_OPTIONS.map(option => option.value));
const TARGETS = new Set(TARGET_OPTIONS.map(option => option.value));
const NEED_SELECTION = '请在「哈克回函」页面中选齐三项并填写原话后再生成。';
const TEXT_TOO_LONG = `原话太长了（最多 ${MAX_INPUT_CHARS} 字），请截取要回复的那一段。`;
const NEED_TEXT = '请先填写要回复的原话或转述。';

export function isEffort(value) {
  return EFFORTS.has(value);
}

export function isOccasion(value) {
  return OCCASIONS.has(value);
}

export function isTarget(value) {
  return TARGETS.has(value);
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

  if (!isEffort(payload.effort)) {
    throw new PluginInputError('BAD_EFFORT', '推理档只能选择 low 或 high。');
  }
  if (!isOccasion(payload.occasion)) {
    throw new PluginInputError('BAD_OCCASION', '发送场合只能选择群聊或私聊。');
  }
  if (!isTarget(payload.target)) {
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
 * Turn the model's raw text into the response shown on the 「哈克回函」 page.
 * Only strip transport wrappers (outer whitespace, a Markdown fence, or a
 * preamble before the first contract marker); do not rewrite the reply itself.
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizeReply(raw) {
  if (typeof raw !== 'string') throw new PluginFormatError();

  let text = raw.replace(/\r\n?/g, '\n').trim();
  // Prefer the real reply marker at column zero. A model may show an indented
  // standalone marker inside a format example before the actual reply, so only
  // fall back to a wholly indented reply when no column-zero marker exists.
  const start = REPLY_MARKER_AT_LINE_START.exec(text) ?? REPLY_MARKER_INDENTED.exec(text);
  if (start === null) throw new PluginFormatError();
  text = text.slice(start.index).trim();

  // Slicing at the first contract marker above already discarded any opening
  // fence or preamble before the marker. Models may also wrap only the body
  // (or every block) in fences, sometimes with indentation or without a
  // closing fence. Walk every contract block, remove fence lines, and drop a
  // trailing non-contract postscript after a closing fence.
  const lines = text.split('\n');
  const isFenceLine = (line) => /^```[^`]*$/u.test(line.trim());
  // Contract block headings are produced by the bundled skill and may differ
  // slightly from the examples (for example a missing space after "——" or a
  // full-width colon after "彩蛋"). Be generous here: this test only decides
  // whether a fence wrapper has ended before another block, so a false
  // positive is safer than silently dropping a valid trailing block.
  const isBlockStart = (line) =>
    /^(?:【[^】\n]+】|——|彩蛋|说明\s*[:：])/u.test(line.trim());
  // A trailing method note, Easter egg, or explanation is not a section
  // heading. Only bracket headings start a new body section; using the broad
  // marker above here would make a closing fence look like a new wrapper
  // when a relaxed ending line is followed by commentary. Require the bracket
  // to be the whole heading line so a body line such as
  // "【群公告】 明天交报表" stays body text. Trailing whitespace is removed by
  // trim() before the match, so a heading with trailing spaces still counts.
  const isSectionHeading = (line) => /^【[^】\n]+】$/u.test(line.trim());
  const nextContractBlock = (from) => {
    let index = from;
    while (
      index < lines.length
      && (lines[index].trim() === '' || isFenceLine(lines[index].trim()))
    ) index += 1;
    return {
      index: index === lines.length ? -1 : index,
      matched: index !== lines.length && isBlockStart(lines[index]),
    };
  };
  const firstBodyLine = lines.findIndex((line, index) => index > 0 && line.trim() !== '');
  const firstIsFence = firstBodyLine > 0 && isFenceLine(lines[firstBodyLine]);
  const droppedIndices = new Set();
  // Find the next contract block that starts after commentary. Commentary is
  // dropped, but a later valid block (for example 【短版】 or a method note)
  // must survive the postscript of the block before it.
  const nextBlockStart = (from) => {
    for (let at = from; at < lines.length; at += 1) {
      const trimmed = lines[at].trim();
      if (trimmed === '' || isFenceLine(trimmed)) continue;
      if (isBlockStart(trimmed)) return at;
    }
    return -1;
  };
  // Drop a wrapper/orphan fence and the commentary up to the next block,
  // keeping the blank separator lines directly before that block.
  const dropCommentary = (from, boundary) => {
    let end = boundary;
    while (end > from + 1 && lines[end - 1].trim() === '') end -= 1;
    for (let at = from; at < end; at += 1) droppedIndices.add(at);
  };
  const laterFence = (from) => {
    let hasContent = false;
    for (let later = from + 1; later < lines.length; later += 1) {
      const trimmed = lines[later].trim();
      if (trimmed === '') continue;
      if (isFenceLine(trimmed)) return hasContent;
      // A fence that belongs to a later contract block (for example the
      // 【短版】 wrapper) must not pair with this fence as a quotation. Stop
      // at the next section heading so the caller can drop only the
      // commentary in between and keep processing the later block. Other
      // block-like lines (method notes, Easter eggs, and bracket-led body
      // text) may legitimately appear inside a fenced quotation, so they do
      // not end the scan.
      if (isSectionHeading(trimmed)) return false;
      hasContent = true;
    }
    return false;
  };
  let fenceMode = null; // null | 'wrapper' | 'quote' | 'wrapper-quote'
  let wrapperHasContent = false;
  let hasBodyContent = false;
  let dropFrom = -1;
  const preservedFenceIndices = new Set();
  for (let index = 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (isFenceLine(trimmed)) {
      if (fenceMode === 'quote') {
        // A paired fence inside the body is a quotation, not the end of the
        // reply. Keep whatever follows it.
        preservedFenceIndices.add(index);
        fenceMode = null;
        hasBodyContent = true;
        continue;
      }
      if (fenceMode === 'wrapper-quote') {
        // Close the quotation, then keep looking for the wrapper's own end.
        preservedFenceIndices.add(index);
        fenceMode = 'wrapper';
        continue;
      }
      if (fenceMode === 'wrapper') {
        if (!wrapperHasContent) {
          if (laterFence(index)) {
            // The first fence after a wrapper opener is a quotation opener
            // when a later fence can close it. Keep that pair and treat the
            // quoted content as wrapper content so the wrapper's real closing
            // fence is not mistaken for another empty wrapper.
            preservedFenceIndices.add(index);
            fenceMode = 'wrapper-quote';
            wrapperHasContent = true;
            continue;
          }
          // An empty wrapper (` ``` ` immediately followed by ` ``` `) closes
          // here just like a wrapper that had body content: fall through so
          // its postscript commentary is dropped while a later contract block
          // is preserved.
        }
        // A wrapper that began at the start of a block ends here. Only discard
        // what follows when it is clearly commentary rather than another
        // contract block. A further fence before commentary means the body
        // contains its own fenced quotation inside the wrapper.
        const next = nextContractBlock(index + 1);
        if (next.matched) {
          fenceMode = null;
          wrapperHasContent = false;
          hasBodyContent = false;
          continue;
        }
        if (laterFence(index)) {
          preservedFenceIndices.add(index);
          fenceMode = 'wrapper-quote';
          continue;
        }
        if (next.index !== -1) {
          // The fence closes the wrapper and commentary follows. If another
          // contract block starts after that commentary, drop only the fence
          // and commentary and keep processing from the next block.
          const boundary = nextBlockStart(next.index);
          if (boundary !== -1) {
            dropCommentary(index, boundary);
            fenceMode = null;
            wrapperHasContent = false;
            hasBodyContent = false;
            index = boundary - 1;
            continue;
          }
          dropFrom = index;
          break;
        }
        fenceMode = null;
        wrapperHasContent = false;
        continue;
      }
      if (!hasBodyContent) {
        fenceMode = 'wrapper';
        wrapperHasContent = false;
        continue;
      }
      // A fence immediately after body text is ambiguous: it may close an
      // outer wrapper before the next block, open a quotation inside the
      // body, or be a trailing orphan. Prefer preserving content when a
      // matching fence exists.
      {
        const next = nextContractBlock(index + 1);
        if (next.matched) {
          hasBodyContent = false;
          continue;
        }
        if (laterFence(index)) {
          preservedFenceIndices.add(index);
          fenceMode = 'quote';
          continue;
        }
        if (next.index !== -1) {
          // A trailing orphan fence closes nothing; drop it together with the
          // commentary when a later contract block continues afterwards.
          const boundary = nextBlockStart(next.index);
          if (boundary !== -1) {
            dropCommentary(index, boundary);
            fenceMode = null;
            wrapperHasContent = false;
            hasBodyContent = false;
            index = boundary - 1;
            continue;
          }
          dropFrom = index;
          break;
        }
        continue;
      }
    }
    if (fenceMode === 'quote' || fenceMode === 'wrapper-quote') continue;
    if (trimmed === '') continue;
    if (fenceMode === 'wrapper') wrapperHasContent = true;
    hasBodyContent = !isSectionHeading(lines[index]);
  }
  let keptLines = lines.filter((line, index) => {
    if (dropFrom !== -1 && index >= dropFrom) return false;
    if (droppedIndices.has(index)) return false;
    return !isFenceLine(line) || preservedFenceIndices.has(index);
  });
  // Blank lines between the marker and a body-only opening fence are wrapper
  // spacing, not reply content. Blank lines between later blocks stay.
  if (firstIsFence) {
    const firstKeptBody = keptLines.findIndex((line, index) => index > 0 && line.trim() !== '');
    if (firstKeptBody !== -1) {
      keptLines = [keptLines[0], ...keptLines.slice(firstKeptBody)];
    }
  }
  text = keptLines.join('\n').trim();
  if (text.length <= REPLY_MARKER.length) {
    throw new PluginFormatError();
  }
  return text;
}
