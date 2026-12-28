/**
 * Dual-engine OCR for dsh-ypm-reply:
 *   1. Priority 1: host vision model via ports.attachments.saveImage + ports.llm.stream
 *   2. Priority 2: Windows native WinRT OcrEngine via PowerShell (-STA)
 *
 * External AbortSignal cancellations stop immediately and never trigger the
 * WinRT fallback. User-facing errors never leak paths, stack traces, or raw
 * provider/system stderr text.
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginInputError } from './contract.js';
import { collectTextStream } from './stream.js';
import { clampTimeoutMs, MAX_TIMER_DELAY_MS } from './timeout.js';

// Keep MAX_OCR_IMAGE_BYTES and ALLOWED_OCR_MEDIA_TYPES in sync with client.js.
// test/client.test.js guards both values against drift.
export const MAX_OCR_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_OCR_HTTP_BODY_BYTES = 15 * 1024 * 1024;
export const ALLOWED_OCR_MEDIA_TYPES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
export const VISION_OCR_TIMEOUT_MS = 30_000;
export const WINRT_OCR_TIMEOUT_MS = 20_000;
export { MAX_TIMER_DELAY_MS };

// Backward-compatible OCR wrapper around the shared timeout clamp helper.
export function boundedOcrTimeoutMs(timeoutMs) {
  return clampTimeoutMs(timeoutMs);
}

export const OCR_SYSTEM_PROMPT = [
  '你是一个严格的 OCR 文字转写器。',
  '请仅逐字提取图片中的可见文字，严格保持原始换行与阅读顺序。',
  '不要总结、不要扩写、不要改写、不要点评、不要翻译、不要加前言或后语、不要使用 Markdown 代码块包裹。',
  '如果是聊天截图，按消息出现的顺序逐行输出文字内容。',
  '如果图片中没有任何可识别的文字，请只输出空内容，不要做任何解释。',
].join('\n');

export const OCR_USER_PROMPT = '请逐字提取这张图片中的所有文字，保持原始换行和阅读顺序，不要添加任何说明。';

const ALLOWED_MEDIA_TYPE_SET = new Set(ALLOWED_OCR_MEDIA_TYPES);
const MEDIA_TYPE_EXT = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
});
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;
const MAX_OCR_BASE64_CHARS = Math.ceil(MAX_OCR_IMAGE_BYTES / 3) * 4;
const OCR_IMAGE_LIMIT_MIB = MAX_OCR_IMAGE_BYTES / (1024 * 1024);
const OCR_IMAGE_TOO_LARGE_MESSAGE =
  `图片超过 ${OCR_IMAGE_LIMIT_MIB} MiB 上限，请压缩或裁剪后再试。`;
const OCR_FAILED_MESSAGE = '图片文字识别失败，请更换更清晰的截图或手动输入。';
const OCR_EMPTY_TEXT_MESSAGE = '未在图片中识别到可用文字，请更换更清晰的截图或手动输入。';

// WinRT OCR PowerShell script. The image file path is passed strictly via the
// YPM_OCR_IMAGE_PATH environment variable (never interpolated into code).
const WINRT_OCR_PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]

function Await-WinRT($winRtTask, $resultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($resultType)
  $netTask = $asTask.Invoke($null, @($winRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType = WindowsRuntime]
[void][Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$engine = $null
$zhLang = [Windows.Globalization.Language]::new('zh-Hans-CN')
if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($zhLang)) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($zhLang)
}
if ($null -eq $engine) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if ($null -eq $engine) {
  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
  if ($null -ne $langs -and $langs.Count -gt 0) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langs[0])
  }
}
if ($null -eq $engine) {
  [Console]::Error.WriteLine('OCR_NO_ENGINE')
  exit 2
}

$imgPath = $env:YPM_OCR_IMAGE_PATH
if ([string]::IsNullOrWhiteSpace($imgPath)) {
  [Console]::Error.WriteLine('OCR_NO_PATH')
  exit 3
}

$stream = $null
$bitmap = $null
try {
  $file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
  $stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $maxDim = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
    if ($decoder.PixelWidth -gt $maxDim -or $decoder.PixelHeight -gt $maxDim) {
      [Console]::Error.WriteLine('OCR_IMAGE_TOO_LARGE')
      exit 5
    }
    $bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  } catch {
    [Console]::Error.WriteLine('OCR_DECODE_FAILED')
    exit 4
  }
  $ocrResult = Await-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @($ocrResult.Lines | ForEach-Object { $_.Text })
  $outWriter = [System.IO.StreamWriter]::new([Console]::OpenStandardOutput(), [System.Text.UTF8Encoding]::new($false))
  $outWriter.Write(($lines -join "\`n"))
  $outWriter.Flush()
  $outWriter.Dispose()
} finally {
  if ($null -ne $bitmap) { try { $bitmap.Dispose() } catch {} }
  if ($null -ne $stream) { try { $stream.Dispose() } catch {} }
}
`.trim();

export class OcrAbortedError extends Error {
  constructor(message = '已取消图片识别。') {
    super(message);
    this.name = 'OcrAbortedError';
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Sniff image magic header bytes for PNG, JPEG, WebP, and GIF.
 *
 * @param {Uint8Array} bytes
 * @returns {'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | undefined}
 */
export function detectImageMediaType(bytes) {
  if (!(bytes instanceof Uint8Array)) return undefined;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes.byteLength >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return undefined;
}

function sanitizeImageName(value) {
  if (typeof value !== 'string') return undefined;
  const leaf = value.split(/[/\\]/u).pop() ?? '';
  const clean = (text) => text
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/gu, '')
    .trim()
    .replace(/[. ]+$/u, '');
  let cleaned = clean(leaf);
  if (cleaned.length === 0) return undefined;
  // Bound the scan before materializing code points: `cleaned` can originate
  // from an untrusted JSON name up to the HTTP body limit. 241 UTF-16 units
  // always cover at least 121 code points when the name needs truncation, so
  // this keeps the existing 120-code-point cutoff without a footprint tied to
  // the full untrusted string.
  const codePoints = Array.from(cleaned.slice(0, 241));
  if (codePoints.length > 120) cleaned = clean(codePoints.slice(0, 120).join(''));
  if (cleaned.length === 0) return undefined;
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(cleaned)) return undefined;
  return cleaned;
}

/**
 * Validate and decode a JSON OCR payload: { dataBase64, mediaType, name? }.
 *
 * @param {string | object} raw
 * @returns {{ bytes: Uint8Array; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; name?: string }}
 */
export function parseOcrPayload(raw) {
  let payload;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (Buffer.byteLength(trimmed, 'utf8') > MAX_OCR_HTTP_BODY_BYTES) {
      throw new PluginInputError(
        'BODY_TOO_LARGE',
        `请求体超过 ${MAX_OCR_HTTP_BODY_BYTES / (1024 * 1024)} MiB 上限，请压缩或裁剪图片后再试。`,
      );
    }
    try {
      payload = JSON.parse(trimmed);
    } catch {
      throw new PluginInputError('BAD_PAYLOAD', '图片识别请求格式无效，请重新选择图片。');
    }
  } else if (isPlainObject(raw)) {
    payload = raw;
  } else {
    throw new PluginInputError('BAD_PAYLOAD', '图片识别请求格式无效，请重新选择图片。');
  }

  if (!isPlainObject(payload)) {
    throw new PluginInputError('BAD_PAYLOAD', '图片识别请求格式无效，请重新选择图片。');
  }

  const mediaType = typeof payload.mediaType === 'string'
    ? payload.mediaType.trim().toLowerCase()
    : '';
  if (!ALLOWED_MEDIA_TYPE_SET.has(mediaType)) {
    throw new PluginInputError('BAD_MEDIA_TYPE', '仅支持 PNG、JPEG、WebP 或 GIF 格式的图片。');
  }

  if (typeof payload.dataBase64 !== 'string') {
    throw new PluginInputError('EMPTY_IMAGE', '请先选择或粘贴一张图片。');
  }
  const base64 = payload.dataBase64.trim();
  if (base64.length === 0) {
    throw new PluginInputError('EMPTY_IMAGE', '请先选择或粘贴一张图片。');
  }
  if (base64.length > MAX_OCR_BASE64_CHARS) {
    throw new PluginInputError('IMAGE_TOO_LARGE', OCR_IMAGE_TOO_LARGE_MESSAGE);
  }
  if (base64.length % 4 !== 0 || !BASE64_PATTERN.test(base64)) {
    throw new PluginInputError('BAD_BASE64', '图片数据编码无效，请重新选择图片。');
  }

  let padding = 0;
  if (base64.endsWith('==')) padding = 2;
  else if (base64.endsWith('=')) padding = 1;
  const decodedBytes = (base64.length / 4) * 3 - padding;
  if (decodedBytes <= 0) {
    throw new PluginInputError('EMPTY_IMAGE', '请先选择或粘贴一张图片。');
  }
  if (decodedBytes > MAX_OCR_IMAGE_BYTES) {
    throw new PluginInputError('IMAGE_TOO_LARGE', OCR_IMAGE_TOO_LARGE_MESSAGE);
  }

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.byteLength !== decodedBytes || buffer.byteLength > MAX_OCR_IMAGE_BYTES) {
    throw new PluginInputError('BAD_BASE64', '图片数据编码无效，请重新选择图片。');
  }

  const detected = detectImageMediaType(buffer);
  if (!detected) {
    throw new PluginInputError('INVALID_IMAGE_HEADER', '图片内容无效或格式不受支持，仅支持 PNG、JPEG、WebP 或 GIF。');
  }
  if (detected !== mediaType) {
    throw new PluginInputError('MEDIA_TYPE_MISMATCH', '图片内容与声明的格式不一致，请重新选择图片。');
  }

  const name = sanitizeImageName(payload.name);
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  return name ? { bytes, mediaType, name } : { bytes, mediaType };
}

// CJK ideographs and fullwidth/Chinese punctuation commonly separated by spaces
// in Windows WinRT OcrEngine zh-Hans-CN output. Curly quotes, em dashes,
// ellipses, and middle dots are also valid Latin punctuation, so they only join
// neighboring spaces when directly adjacent to Han/fullwidth characters.
const CJK_OR_PUNCT_CLASS = '[\\p{Script=Han}\\u3000-\\u303F\\uFF01-\\uFF60\\uFFE0-\\uFFE6]';
const CJK_PUNCT_CLASS = '[\\u3000-\\u303F\\uFF01-\\uFF60\\uFFE0-\\uFFE6]';
const SHARED_PUNCT_CLASS = '[“”‘’—…·]';
const SPACE_BETWEEN_CJK = new RegExp(`(?<=${CJK_OR_PUNCT_CLASS})[ \\t]+(?=${CJK_OR_PUNCT_CLASS})`, 'gu');
const SPACE_AROUND_CJK_ADJACENT_SHARED_PUNCT = new RegExp(
  `(?:(?<=${CJK_OR_PUNCT_CLASS})[ \\t]+(?=${SHARED_PUNCT_CLASS})`
  + `|(?<=${SHARED_PUNCT_CLASS})[ \\t]+(?=${CJK_OR_PUNCT_CLASS}))`,
  'gu',
);
const SPACE_AFTER_CJK_PUNCT = new RegExp(`(?<=${CJK_PUNCT_CLASS})[ \\t]+(?=\\S)`, 'gu');
const SPACE_BEFORE_CJK_PUNCT = new RegExp(`(?<=\\S)[ \\t]+(?=${CJK_PUNCT_CLASS})`, 'gu');
const SPACE_CJK_BEFORE_ASCII_PUNCT = /(?<=[\p{Script=Han}])[ \t]+(?=[,.:;!?%)\]】])/gu;
const SPACE_CLOSE_BEFORE_ASCII_PUNCT = /(?<=[)\]】])[ \t]+(?=[,.:;!?])/gu;
const SPACE_ASCII_OPEN_BEFORE_CJK = /(?<=[(\[【])[ \t]+(?=[\p{Script=Han}])/gu;
const SPACE_AROUND_TIME_COLON = /(?<=\d)[ \t]*:[ \t]*(?=\d)/gu;
const FENCE_OPEN_PATTERN = /^```([A-Za-z0-9_-]*)[ \t]*$/u;
const FENCE_CLOSE_PATTERN = /^```[ \t]*$/u;
// Info strings a model uses when it accidentally wraps the whole transcription
// in a fence. Any other language tag (js, python, ...) marks the fence as
// transcribed content and must be kept.
const WRAPPER_FENCE_INFOS = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'markdown', 'md', 'ocr']);
// A prefix line before an outer fence is only treated as an OCR wrapper when it
// reads like a short transcription explanation (e.g. "识别结果如下：").
const OCR_PREFIX_PATTERN = /(?:ocr|识别|转写|转录|提取|文字|文本|内容|结果|说明|如下|以下|transcri|recogni|result|output|plain text)/iu;
const CODE_LIKE_LINE_PATTERNS = [
  /^[ \t]*(?:const|let|var|function|class|import|export|return|if|else|for|while|switch|case|break|continue|try|catch|finally|throw|async|await|def|new|package|interface|struct|enum|fn|impl|pub|using|namespace)\b[^\n]*[=(){}\[\];:>]/mu,
  /^[ \t]*(?:#include|#define|#pragma|public|private|protected|static|void|int|long|short|float|double|char|bool|string)\b/mu,
  // SQL keywords are uppercase-only like the other code keywords above; a
  // sentence such as “Create a group…” must not be mistaken for a CREATE
  // statement. Requiring the statement's SQL shape further limits false hits.
  /^[ \t]*(?:SELECT\b[^\n]*\bFROM\b|INSERT\b[^\n]*\bINTO\b|UPDATE\b[^\n]*\bSET\b|DELETE\b[^\n]*\bFROM\b|CREATE\b[^\n]*\b(?:TABLE|VIEW|INDEX|DATABASE|SCHEMA|TRIGGER|PROCEDURE|FUNCTION)\b|ALTER\b[^\n]*\b(?:TABLE|VIEW|INDEX|DATABASE|SCHEMA|TRIGGER)\b|DROP\b[^\n]*\b(?:TABLE|VIEW|INDEX|DATABASE|SCHEMA|TRIGGER)\b)/mu,
  /=>|===|!==|::|->|\+\+|--/u,
  /[{}][ \t]*$/mu,
  /^[ \t]*[A-Za-z_$][A-Za-z0-9_$]*[ \t]*=(?!=)/mu,
  /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?>/u,
  /^[ \t]*[A-Za-z_$][A-Za-z0-9_$]*\.[A-Za-z_$][A-Za-z0-9_$]*\(/mu,
];

function looksLikeCode(lines) {
  return lines.some((line) => CODE_LIKE_LINE_PATTERNS.some((pattern) => pattern.test(line)));
}

function stripOuterFence(text) {
  const lines = text.split('\n');
  if (lines.length < 2) return text;
  const closingIndex = lines.length - 1;
  if (!FENCE_CLOSE_PATTERN.test(lines[closingIndex].trim())) return text;
  // Find the first opening fence. Everything before it is a prefix; a prefix is
  // only acceptable when it consists of short OCR-result explanation lines
  // (blank lines allowed), never when it introduces content such as "看这段：".
  let openingIndex = -1;
  for (let index = 0; index < closingIndex; index += 1) {
    if (FENCE_OPEN_PATTERN.test(lines[index].trim())) {
      openingIndex = index;
      break;
    }
  }
  if (openingIndex === -1) return text;
  const openingTag = FENCE_OPEN_PATTERN.exec(lines[openingIndex].trim())?.[1] ?? '';
  if (!WRAPPER_FENCE_INFOS.has(openingTag.toLowerCase())) return text;
  const prefixLines = lines.slice(0, openingIndex);
  const prefixIsExplanation = prefixLines.every((line) => {
    const trimmed = line.trim();
    return trimmed.length === 0
      || (trimmed.length <= 40 && OCR_PREFIX_PATTERN.test(trimmed));
  });
  if (!prefixIsExplanation) return text;
  const inner = lines.slice(openingIndex + 1, closingIndex);
  if (inner.some((line) => /^```/u.test(line.trim()))) return text;
  // Code (fenced or not) is content the screenshot really shows, not an
  // accidental plain-text wrapper around the transcription.
  if (looksLikeCode(inner)) return text;
  return [...prefixLines, ...inner].join('\n');
}

function trimBlankEdgeLines(text) {
  const lines = text.split('\n');
  let start = 0;
  let end = lines.length - 1;
  while (start <= end && lines[start].trim().length === 0) start += 1;
  while (end >= start && lines[end].trim().length === 0) end -= 1;
  if (start > end) return '';
  return lines.slice(start, end + 1).join('\n');
}

/**
 * Normalize OCR output text. For Windows WinRT OCR, collapse spurious spaces
 * inserted between Chinese characters and Chinese punctuation while preserving
 * English/number word spacing and original line breaks.
 *
 * @param {string} rawText
 * @param {'vision' | 'winrt-ocr'} [engine]
 * @returns {string}
 */
export function normalizeOcrText(rawText, engine = 'vision') {
  if (typeof rawText !== 'string') return '';
  let text = rawText.replace(/\r\n?/gu, '\n');

  if (engine === 'vision') {
    // Trim only blank edge lines so leading indentation of the first content
    // line survives, matching the WinRT branch. Removing blank edges first also
    // lets stripOuterFence see a trailing closing fence on the last line.
    const fenced = stripOuterFence(trimBlankEdgeLines(text));
    return trimBlankEdgeLines(
      fenced
        .split('\n')
        .map((line) => line.replace(/[ \t]+$/gu, ''))
        .join('\n')
        .replace(/\n{3,}/gu, '\n\n'),
    );
  }

  return text
    .split('\n')
    .map((rawLine) => {
      let line = rawLine.replace(/[ \t]+$/u, '');
      if (line.trim().length === 0) return '';
      line = line.replace(SPACE_BETWEEN_CJK, '');
      line = line.replace(SPACE_AROUND_CJK_ADJACENT_SHARED_PUNCT, '');
      line = line.replace(SPACE_AFTER_CJK_PUNCT, '');
      line = line.replace(SPACE_BEFORE_CJK_PUNCT, '');
      line = line.replace(SPACE_CJK_BEFORE_ASCII_PUNCT, '');
      line = line.replace(SPACE_CLOSE_BEFORE_ASCII_PUNCT, '');
      line = line.replace(SPACE_ASCII_OPEN_BEFORE_CJK, '');
      line = line.replace(SPACE_AROUND_TIME_COLON, ':');
      return line;
    })
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .replace(/^(?:[ \t]*\n)+/u, '')
    .replace(/(?:\n[ \t]*)+$/u, '');
}

// Known modality tokens and the text/image capabilities each one safely
// implies. Unknown tokens are deliberately absent: they cannot form an
// explicit exclusion. `image` alone stays image-only, while `vision`/`visual`
// describe chat models that also accept images, so they keep text usable and
// satisfy hasVisionModalities.
const MODALITY_TOKEN_CAPABILITIES = new Map([
  ['text', { text: true, image: false }],
  ['chat', { text: true, image: false }],
  ['completion', { text: true, image: false }],
  ['completions', { text: true, image: false }],
  ['image', { text: false, image: true }],
  ['vision', { text: true, image: true }],
  ['visual', { text: true, image: true }],
  ['multimodal', { text: true, image: true }],
  ['omni', { text: true, image: true }],
  // Known non-text/non-image inputs still exclude text and image explicitly.
  ['audio', { text: false, image: false }],
  ['video', { text: false, image: false }],
  ['pdf', { text: false, image: false }],
  ['embedding', { text: false, image: false }],
  ['embeddings', { text: false, image: false }],
]);

function parseModalityTokens(value) {
  if (Array.isArray(value)) {
    const tokens = [];
    for (const item of value) {
      if (typeof item !== 'string') continue;
      tokens.push(...parseModalityTokens(item));
    }
    return tokens;
  }
  if (typeof value === 'string') {
    return value.toLowerCase()
      .replace(/\bmulti[\s_-]*modal\b/gu, 'multimodal')
      .split(/[^a-z0-9]+/u)
      .filter((token) => token.length > 0);
  }
  return undefined;
}

/**
 * Turn one modality token list into a capability declaration. Unknown tokens
 * are ignored; a list with no known token returns undefined so it does not
 * pretend the model explicitly excludes text or image.
 *
 * @param {string[]} tokens
 * @returns {{ text: boolean; image: boolean } | undefined}
 */
function declarationFromModalityTokens(tokens) {
  let text = false;
  let image = false;
  let known = false;
  for (const token of tokens) {
    const capability = MODALITY_TOKEN_CAPABILITIES.get(token);
    if (capability === undefined) continue;
    known = true;
    if (capability.text) text = true;
    if (capability.image) image = true;
  }
  return known ? { text, image } : undefined;
}

/**
 * Normalize the input modalities a host model entry declares across the shapes
 * used by DSH hosts: inputModalities/modalities arrays, inputModality/modality
 * strings, and capabilities.text / capabilities.image.
 *
 * Returns undefined when the entry declares no modality information. Otherwise
 * `text` and `image` are true when the declaring sources include that modality,
 * false when any source explicitly excludes it, and undefined when no source
 * mentions it. Adapters can reuse this for text usability with
 * `normalizeModelModalities(item)?.text !== false`.
 *
 * Known modality tokens are normalized before declaring: text/chat/completion/
 * completions mean text; image alone means image only; vision/visual,
 * multimodal/multi-modal/omni mean text+image; and audio/video/pdf/embedding
 * explicitly exclude both. A token list containing only unknown tokens is
 * treated as an undeclared source (ignored) rather than as an exclusion.
 *
 * @param {unknown} info
 * @returns {{ text: boolean | undefined; image: boolean | undefined } | undefined}
 */
export function normalizeModelModalities(info) {
  if (!isPlainObject(info)) return undefined;
  const declarations = [];
  const capabilities = isPlainObject(info.capabilities) ? info.capabilities : undefined;
  if (capabilities) {
    const text = typeof capabilities.text === 'boolean' ? capabilities.text : undefined;
    const image = typeof capabilities.image === 'boolean' ? capabilities.image : undefined;
    if (text !== undefined || image !== undefined) declarations.push({ text, image });
  }
  for (const key of ['inputModalities', 'modalities', 'inputModality', 'modality']) {
    const tokens = parseModalityTokens(info[key]);
    if (tokens === undefined || tokens.length === 0) continue;
    const declaration = declarationFromModalityTokens(tokens);
    if (declaration !== undefined) declarations.push(declaration);
  }
  if (declarations.length === 0) return undefined;
  const textDeclared = declarations.some((entry) => entry.text !== undefined);
  const imageDeclared = declarations.some((entry) => entry.image !== undefined);
  const text = textDeclared ? declarations.every((entry) => entry.text !== false) : undefined;
  const image = imageDeclared ? declarations.every((entry) => entry.image !== false) : undefined;
  return { text, image };
}

/**
 * Whether a host model entry advertises image input with text support, using
 * the host-compatible modality shapes handled by normalizeModelModalities.
 *
 * @param {unknown} info
 * @returns {boolean}
 */
export function hasVisionModalities(info) {
  const modalities = normalizeModelModalities(info);
  return modalities !== undefined
    && modalities.image === true
    && modalities.text !== false;
}

function waitForAbort(value, signal) {
  if (!signal) return Promise.resolve(value);
  if (signal.aborted) {
    // The caller is about to reject with the abort reason; make sure a late
    // rejection from the abandoned host promise cannot become unhandled.
    Promise.resolve(value).catch(() => {});
    return Promise.reject(signal.reason ?? new OcrAbortedError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new OcrAbortedError());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(value).then(
      (result) => {
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export function toProviderId(entry) {
  let raw;
  if (typeof entry === 'string') raw = entry;
  else raw = entry?.id;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Normalize a host's default provider/model selection, rejecting empty values.
 *
 * @param {unknown} selection
 * @returns {{ provider: string; model: string } | undefined}
 */
export function normalizeModelSelection(selection) {
  if (!selection || typeof selection !== 'object') return undefined;
  const provider = typeof selection.provider === 'string' ? selection.provider.trim() : '';
  const model = typeof selection.model === 'string' ? selection.model.trim() : '';
  if (provider.length === 0 || model.length === 0) return undefined;
  return { provider, model };
}

/**
 * Whether a provider model entry can be used for a text reply. Entries without
 * modality declarations stay eligible; only an explicit non-text declaration
 * excludes a model.
 *
 * @param {unknown} item
 * @returns {boolean}
 */
export function isUsableTextModelEntry(item) {
  if (typeof item === 'string') return item.trim().length > 0;
  if (!item || typeof item !== 'object') return false;
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return false;
  return normalizeModelModalities(item)?.text !== false;
}

/**
 * Walk provider/model entries until the predicate accepts a usable candidate.
 *
 * The caller supplies `guard` so a pure core scan can be wrapped in its own
 * abort or deadline policy. Rejections from listProviders are thrown; model
 * list failures are handed to `onProviderError`, which returns true to keep
 * scanning or false to rethrow. Non-array provider/model results are skipped.
 *
 * @param {object} options
 * @param {() => Promise<unknown>} options.listProviders
 * @param {(providerId: string) => Promise<unknown>} options.listModels
 * @param {(item: unknown) => boolean} options.accept
 * @param {AbortSignal} [options.signal]
 * @param {(start: () => Promise<unknown>) => Promise<unknown>} [options.guard]
 * @param {(providerId: string, error: unknown) => boolean | Promise<boolean>} [options.onProviderError]
 * @returns {Promise<{ status: 'found'; model: { provider: string; model: string } }
 *   | { status: 'unavailable' }
 *   | { status: 'aborted' }
 *   | { status: 'exhausted' }>}
 */
export async function scanProviderModels({
  listProviders,
  listModels,
  accept,
  signal,
  guard = (start) => Promise.resolve().then(start),
  onProviderError,
}) {
  if (signal?.aborted) return { status: 'aborted' };
  if (typeof listProviders !== 'function' || typeof listModels !== 'function') return { status: 'unavailable' };
  if (typeof accept !== 'function') throw new TypeError('扫描模型列表需要候选过滤函数');

  const providers = await guard(() => listProviders());
  if (signal?.aborted) return { status: 'aborted' };
  if (!Array.isArray(providers)) return { status: 'unavailable' };

  for (const entry of providers) {
    if (signal?.aborted) return { status: 'aborted' };
    const providerId = toProviderId(entry);
    if (!providerId) continue;

    let models;
    try {
      models = await guard(() => listModels(providerId));
    } catch (error) {
      if (signal?.aborted) return { status: 'aborted' };
      if (typeof onProviderError === 'function' && await onProviderError(providerId, error)) continue;
      throw error;
    }
    if (signal?.aborted) return { status: 'aborted' };
    if (!Array.isArray(models)) continue;

    for (const item of models) {
      if (!accept(item)) continue;
      let model = '';
      if (typeof item === 'string') {
        model = item.trim();
      } else if (item && typeof item === 'object' && typeof item.id === 'string') {
        model = item.id.trim();
      }
      if (!model) continue;
      let resolvedProvider = providerId;
      if (
        item && typeof item === 'object'
        && typeof item.provider === 'string'
        && item.provider.trim().length > 0
      ) {
        resolvedProvider = item.provider.trim();
      }
      return { status: 'found', model: { provider: resolvedProvider, model } };
    }
  }
  return { status: 'exhausted' };
}

/**
 * Create a request-local provider/model scanner for an llm-like port. Host
 * fallback selection and vision model resolution share this helper so provider
 * scan calls, per-provider warning text and warn-once behavior cannot drift.
 *
 * The caller owns the cancellation/deadline policy through `guard` and can
 * classify fatal provider errors with `onProviderError` (return false to
 * rethrow). A signal abort always ends scanning without a warning.
 *
 * @param {object} options
 * @param {object} options.llm
 * @param {(item: unknown) => boolean} [options.accept]
 * @param {AbortSignal} [options.signal]
 * @param {(start: () => Promise<unknown>) => Promise<unknown>} [options.guard]
 * @param {(providerId: string) => Promise<unknown>} [options.listModels]
 * @param {object} [options.logger]
 * @param {(providerId: string, error: unknown) => boolean | Promise<boolean>} [options.onProviderError]
 * @returns {{ warnModelListFailure: (providerId: string, error: unknown) => void,
 *   scan: () => Promise<{ status: 'found'; model: { provider: string; model: string }; providerError: boolean }
 *     | { status: 'unavailable'; providerError: boolean }
 *     | { status: 'aborted'; providerError: boolean }
 *     | { status: 'exhausted'; providerError: boolean }> }}
 */
export function createModelScanner({
  llm,
  accept = isUsableTextModelEntry,
  signal,
  guard = (start) => Promise.resolve().then(start),
  listModels = (providerId) => llm.listModels(providerId),
  logger,
  onProviderError,
}) {
  const warnedProviders = new Set();
  const warnModelListFailure = (providerId, error) => {
    const normalizedProvider = toProviderId(providerId);
    if (warnedProviders.has(normalizedProvider)) return;
    warnedProviders.add(normalizedProvider);
    safeWarn(logger, `dsh-ypm-reply: 查询提供商 ${normalizedProvider} 模型列表失败`, error);
  };

  return {
    warnModelListFailure,
    async scan() {
      let providerError = false;
      const result = await scanProviderModels({
        listProviders: () => llm.listProviders(),
        listModels,
        accept,
        signal,
        guard,
        onProviderError: async (providerId, error) => {
          if (signal?.aborted) return false;
          if (typeof onProviderError === 'function' && !(await onProviderError(providerId, error))) return false;
          providerError = true;
          warnModelListFailure(providerId, error);
          return true;
        },
      });
      return { ...result, providerError };
    },
  };
}

function safeWarn(logger, ...args) {
  try {
    const warn = logger?.warn;
    if (typeof warn === 'function') {
      warn.apply(logger, args);
      return;
    }
  } catch {
    // Logging must never break OCR or replace its result with a 502.
    return;
  }
  try { console.warn(...args); } catch { /* console may also be unavailable */ }
}

/**
 * Resolve a vision-capable model from the supplied host ports.
 * Prefers the current default model when it advertises image and text input
 * (see hasVisionModalities); otherwise picks the first provider/model that does.
 *
 * @param {{llm?: object, defaultSelection?: object, logger?: object}} [ports]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ provider: string; model: string } | undefined>}
 */
export async function resolveVisionModel(ports, signal) {
  const llm = ports?.llm;
  if (!llm) return undefined;

  // Cache listModels per provider for this call only so the default-model probe
  // and the provider scan cannot duplicate the same host request.
  const modelListCache = new Map();
  const loadModels = (providerId) => {
    if (!modelListCache.has(providerId)) {
      modelListCache.set(providerId, Promise.resolve().then(() => llm.listModels(providerId)));
    }
    return modelListCache.get(providerId);
  };

  // Warn at most once per provider within this resolution flow: the
  // default-model probe and the provider scan can both visit the same provider
  // model list (backed by the cache above).
  const scanner = createModelScanner({
    llm,
    signal,
    guard: (start) => waitForAbort(start(), signal),
    accept: hasVisionModalities,
    listModels: loadModels,
    logger: ports?.logger,
  });
  const warnModelListFailure = scanner.warnModelListFailure;

  const selection = normalizeModelSelection(ports?.defaultSelection);
  if (selection) {
    const { provider, model } = selection;
    if (signal?.aborted) return undefined;

    if (typeof llm.resolveModelInfo === 'function') {
      try {
        const info = await waitForAbort(llm.resolveModelInfo(provider, model, signal), signal);
        if (signal?.aborted) return undefined;
        if (hasVisionModalities(info)) return { provider, model };
      } catch (error) {
        if (signal?.aborted) return undefined;
        safeWarn(ports?.logger, 'dsh-ypm-reply: 查询默认模型能力失败', error);
      }
    }

    if (typeof llm.listModels === 'function') {
      try {
        const models = await waitForAbort(loadModels(provider), signal);
        if (signal?.aborted) return undefined;
        if (Array.isArray(models)) {
          const match = models.find((item) => (
            item && typeof item === 'object'
            && typeof item.id === 'string'
            && item.id.trim() === model
          ));
          if (hasVisionModalities(match)) return { provider, model };
        }
      } catch (error) {
        if (signal?.aborted) return undefined;
        warnModelListFailure(provider, error);
      }
    }
  }

  if (typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
    return undefined;
  }

  let scan;
  try {
    scan = await scanner.scan();
  } catch (error) {
    if (signal?.aborted) return undefined;
    safeWarn(ports?.logger, 'dsh-ypm-reply: 查询模型提供商列表失败', error);
    return undefined;
  }
  return scan.status === 'found' ? scan.model : undefined;
}

/**
 * Priority 1: host vision model transcription via ports.attachments.saveImage + ports.llm.stream.
 */
export async function recognizeWithVision({
  ports,
  image,
  signal,
  timeoutMs = VISION_OCR_TIMEOUT_MS,
}) {
  if (signal?.aborted) throw new OcrAbortedError();

  const attachments = ports?.attachments;
  const llm = ports?.llm;
  if (typeof attachments?.saveImage !== 'function' || typeof llm?.stream !== 'function') {
    return { ok: false, reason: 'vision-unavailable' };
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    if (!controller.signal.aborted) controller.abort(signal.reason);
  };
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    if (!controller.signal.aborted) controller.abort(new Error('vision-timeout'));
  }, boundedOcrTimeoutMs(timeoutMs));
  timer.unref?.();

  try {
    const model = await resolveVisionModel(ports, controller.signal);
    if (signal?.aborted) throw new OcrAbortedError();
    if (timedOut) return { ok: false, reason: 'vision-timeout' };
    if (!model) {
      return { ok: false, reason: 'no-vision-model' };
    }

    const saveInput = {
      data: new Uint8Array(image.bytes.buffer, image.bytes.byteOffset, image.bytes.byteLength),
      mediaType: image.mediaType,
      ...(image.name ? { name: image.name } : {}),
      signal: controller.signal,
    };
    const imageRef = await waitForAbort(attachments.saveImage(saveInput), controller.signal);
    if (signal?.aborted) throw new OcrAbortedError();
    if (timedOut) return { ok: false, reason: 'vision-timeout' };
    if (!imageRef || typeof imageRef !== 'object') {
      return { ok: false, reason: 'attachment-save-failed' };
    }

    const stream = llm.stream({
      provider: model.provider,
      model: model.model,
      system: OCR_SYSTEM_PROMPT,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', attachment: imageRef },
          { type: 'text', text: OCR_USER_PROMPT },
        ],
      }],
      signal: controller.signal,
    });
    // Shared chunk classification lives in core/stream.js. OCR keeps its own
    // cancellation policy: check before next() so cancellation/timeout never
    // advances the underlying stream again, wrap next() in the abort wait, and
    // detach iterator cleanup. The classification below still decides between
    // OcrAbortedError and vision-timeout.
    const outcome = await collectTextStream(stream, {
      shouldStop: () => controller.signal.aborted,
      next: (iterator) => waitForAbort(iterator.next(), controller.signal),
      cleanup: 'detach',
    });

    if (signal?.aborted) throw new OcrAbortedError();
    if (timedOut) return { ok: false, reason: 'vision-timeout' };
    if (outcome.failure !== undefined) {
      safeWarn(ports?.logger, 'dsh-ypm-reply: 视觉模型 OCR 流返回错误', outcome.failure);
      return { ok: false, reason: 'vision-stream-error' };
    }
    if (outcome.aborted) return { ok: false, reason: 'vision-stream-aborted' };
    const { finish } = outcome;
    if (outcome.finishKind === 'error') {
      safeWarn(ports?.logger, 'dsh-ypm-reply: 视觉模型 OCR 流以错误结束', finish.failure);
      return { ok: false, reason: 'vision-finish-error' };
    }
    if (outcome.finishKind !== 'stop') {
      const kind = typeof finish?.kind === 'string' ? finish.kind.slice(0, 32) : '';
      return { ok: false, reason: kind ? `vision-finish-${kind}` : 'vision-incomplete' };
    }

    const text = normalizeOcrText(outcome.text, 'vision');
    if (text.length === 0) {
      return { ok: false, reason: 'vision-empty' };
    }
    return { ok: true, text, engine: 'vision' };
  } catch (error) {
    if (error instanceof OcrAbortedError || signal?.aborted) {
      throw new OcrAbortedError();
    }
    if (timedOut) {
      return { ok: false, reason: 'vision-timeout' };
    }
    safeWarn(ports?.logger, 'dsh-ypm-reply: 视觉模型 OCR 失败，准备回退本机离线 OCR', error);
    return { ok: false, reason: 'vision-error' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

function mapWinRtError(stderr, mediaType) {
  if (stderr.includes('OCR_NO_ENGINE')) {
    return '本机未安装可用的 Windows OCR 语言包，请在系统设置中安装中文语言包或配置视觉模型。';
  }
  if (stderr.includes('OCR_DECODE_FAILED')) {
    if (mediaType === 'image/webp') {
      return '当前系统暂不支持离线解码 WebP 图片，请转换为 PNG 或 JPEG，或配置视觉模型后重试。';
    }
    return '无法解码该图片，请确认图片未损坏后重试。';
  }
  if (stderr.includes('OCR_IMAGE_TOO_LARGE')) {
    return '图片超过本机离线 OCR 的尺寸上限，请裁剪或缩小后再试，或配置视觉模型后重试。';
  }
  return '本机离线 OCR 识别失败，请重试或手动输入原话。';
}

const WINRT_ENV_NAMES = new Set([
  'systemroot',
  'windir',
  'systemdrive',
  'comspec',
  'pathext',
  'path',
  'psmodulepath',
  'temp',
  'tmp',
  'userprofile',
  'homedrive',
  'homepath',
]);

function buildWinRtEnvironment(imagePath) {
  const env = { YPM_OCR_IMAGE_PATH: imagePath };
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string' && WINRT_ENV_NAMES.has(key.toLowerCase())) env[key] = value;
  }
  return env;
}

/**
 * Priority 2: Windows native WinRT OcrEngine via PowerShell (-STA).
 */
export async function recognizeWithWinRt({
  image,
  signal,
  timeoutMs = WINRT_OCR_TIMEOUT_MS,
  platform = process.platform,
  spawnImpl = spawn,
  unlinkImpl = unlink,
  tmpDir = tmpdir(),
  logger,
}) {
  if (signal?.aborted) throw new OcrAbortedError();

  if (platform !== 'win32') {
    return {
      ok: false,
      reason: 'unsupported-platform',
      statusCode: 502,
      error: '当前系统不支持 Windows 离线 OCR，请检查 DSH 的视觉模型配置后重试，或手动输入原话。',
    };
  }

  const ext = Object.hasOwn(MEDIA_TYPE_EXT, image.mediaType) ? MEDIA_TYPE_EXT[image.mediaType] : 'png';
  const tempFilePath = join(tmpDir, `dsh-ypm-ocr-${process.pid}-${randomUUID()}.${ext}`);
  const removeTempFile = async () => {
    try {
      await unlinkImpl(tempFilePath);
      return true;
    } catch (error) {
      return error?.code === 'ENOENT';
    }
  };
  let cleanupWarned = false;
  let cleanupFinished = false;
  let cleanupInFlight = null;
  let cleanupAttempts = 0;
  let cleanupTimer = null;
  const warnTempFileResidue = () => {
    if (cleanupWarned) return;
    cleanupWarned = true;
    const message = 'dsh-ypm-reply: OCR 临时截图清理失败，已重试 3 次，文件可能残留在系统临时目录中，请手动清理 dsh-ypm-ocr-* 文件。';
    safeWarn(logger, message);
  };
  const beginCleanup = () => {
    if (cleanupFinished) return Promise.resolve();
    if (cleanupInFlight !== null) return cleanupInFlight;
    cleanupAttempts += 1;
    cleanupInFlight = removeTempFile().then((removed) => {
      cleanupInFlight = null;
      if (removed) {
        cleanupFinished = true;
        return;
      }
      if (cleanupAttempts >= 4) {
        warnTempFileResidue();
        return;
      }
      if (cleanupTimer === null) {
        // Deliberately kept referenced: pending cleanup should finish (or
        // warn) before the process exits instead of silently abandoning the
        // screenshot. A late child `close` wakes this chain early.
        cleanupTimer = setTimeout(() => {
          cleanupTimer = null;
          void beginCleanup().catch(() => {});
        }, 250 * cleanupAttempts);
      }
    });
    return cleanupInFlight;
  };
  const requestCleanup = () => {
    if (cleanupFinished) return Promise.resolve();
    if (cleanupTimer !== null) {
      clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
    return beginCleanup();
  };

  try {
    await writeFile(tempFilePath, image.bytes, { mode: 0o600 });
    if (signal?.aborted) throw new OcrAbortedError();

    const { code, stdout, stderr, timedOut, aborted, spawnError } = await new Promise((resolve) => {
      let settled = false;
      let didTimeout = false;
      let didAbort = false;
      const stdoutChunks = [];
      const stderrChunks = [];

      let child;
      const powershellRoot = (process.env.SystemRoot || process.env.windir || '').trim();
      const powershellExecutable = powershellRoot.length > 0
        ? join(powershellRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        : undefined;
      if (!powershellExecutable) {
        resolve({
          code: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          aborted: false,
          spawnError: new Error('PowerShell executable path unavailable'),
        });
        return;
      }
      try {
        child = spawnImpl(
          powershellExecutable,
          ['-NoProfile', '-NonInteractive', '-STA', '-Command', WINRT_OCR_PS_SCRIPT],
          {
            env: buildWinRtEnvironment(tempFilePath),
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );
      } catch (error) {
        resolve({ code: null, stdout: '', stderr: '', timedOut: false, aborted: false, spawnError: error });
        return;
      }

      // Ensure the temp file is cleaned up even if Windows holds the file
      // handle open until powershell.exe finishes exiting after kill().
      child.once?.('close', () => {
        void requestCleanup().catch(() => {});
      });

      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(outcome);
      };

      const killChild = () => {
        try { child.stdout?.destroy?.(); } catch { /* ignore */ }
        try { child.stderr?.destroy?.(); } catch { /* ignore */ }
        try { child.kill?.(); } catch { /* Process may have already exited. */ }
      };

      const onAbort = () => {
        didAbort = true;
        killChild();
        finish({
          code: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          aborted: true,
          spawnError: null,
        });
      };

      const timer = setTimeout(() => {
        didTimeout = true;
        killChild();
        finish({
          code: null,
          stdout: '',
          stderr: '',
          timedOut: true,
          aborted: false,
          spawnError: null,
        });
      }, boundedOcrTimeoutMs(timeoutMs));
      timer.unref?.();

      signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on?.('data', (chunk) => {
        stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      });
      child.stderr?.on?.('data', (chunk) => {
        stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      });
      child.on?.('error', (error) => {
        finish({
          code: null,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          timedOut: didTimeout,
          aborted: didAbort || Boolean(signal?.aborted),
          spawnError: error,
        });
      });
      child.on?.('close', (exitCode) => {
        finish({
          code: exitCode,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          timedOut: didTimeout,
          aborted: didAbort || Boolean(signal?.aborted),
          spawnError: null,
        });
      });
    });

    if (aborted || signal?.aborted) {
      throw new OcrAbortedError();
    }
    if (timedOut) {
      return {
        ok: false,
        reason: 'winrt-timeout',
        statusCode: 502,
        error: '本机离线 OCR 识别超时，请裁剪图片或重试。',
      };
    }
    if (spawnError || code !== 0) {
      return {
        ok: false,
        reason: 'winrt-failed',
        statusCode: 502,
        error: mapWinRtError(stderr, image.mediaType),
      };
    }

    const text = normalizeOcrText(stdout, 'winrt-ocr');
    if (text.length === 0) {
      return {
        ok: false,
        reason: 'empty-text',
        statusCode: 422,
        error: OCR_EMPTY_TEXT_MESSAGE,
      };
    }
    return { ok: true, text, engine: 'winrt-ocr' };
  } finally {
    try {
      await requestCleanup();
    } catch {
      // Cleanup failures must never replace the OCR result with an exception.
    }
  }
}

/**
 * Dual-engine OCR entrypoint: tries DSH vision model first, automatically
 * falls back to Windows native WinRT OCR on unavailability/failure/timeout/empty.
 * External AbortSignal cancellation aborts immediately without falling back.
 */
export async function recognizeImage({
  ports,
  image,
  signal,
  visionTimeoutMs = VISION_OCR_TIMEOUT_MS,
  winrtTimeoutMs = WINRT_OCR_TIMEOUT_MS,
  platform = process.platform,
  spawnImpl = spawn,
  unlinkImpl = unlink,
  runWinRt,
  tmpDir = tmpdir(),
}) {
  if (signal?.aborted) throw new OcrAbortedError();

  const visionOutcome = await recognizeWithVision({
    ports,
    image,
    signal,
    timeoutMs: visionTimeoutMs,
  });

  if (signal?.aborted) throw new OcrAbortedError();
  if (visionOutcome.ok) {
    return { ok: true, text: visionOutcome.text, engine: 'vision' };
  }

  const winrtRunner = runWinRt ?? recognizeWithWinRt;
  let winrtOutcome;
  try {
    winrtOutcome = await winrtRunner({
      image,
      signal,
      timeoutMs: winrtTimeoutMs,
      platform,
      spawnImpl,
      unlinkImpl,
      tmpDir,
      logger: ports?.logger,
    });
  } catch (error) {
    if (error instanceof OcrAbortedError || signal?.aborted) throw new OcrAbortedError();
    safeWarn(ports?.logger, 'dsh-ypm-reply: 离线 OCR 发生未预期的错误', error);
    winrtOutcome = {
      ok: false,
      reason: 'winrt-error',
      statusCode: 502,
      error: OCR_FAILED_MESSAGE,
    };
  }

  if (signal?.aborted) throw new OcrAbortedError();
  if (winrtOutcome.ok) {
    return {
      ok: true,
      text: winrtOutcome.text,
      engine: 'winrt-ocr',
      fallbackReason: visionOutcome.reason,
    };
  }

  safeWarn(
    ports?.logger,
    `dsh-ypm-reply: 图片识别失败（视觉引擎：${visionOutcome.reason ?? 'unknown'}；`
    + `离线引擎：${winrtOutcome.reason ?? 'unknown'}）`,
  );
  if (winrtOutcome.reason === 'unsupported-platform') {
    if (visionOutcome.reason === 'vision-empty') {
      return {
        ok: false,
        statusCode: 422,
        error: OCR_EMPTY_TEXT_MESSAGE,
      };
    }
    if (visionOutcome.reason === 'vision-timeout') {
      return {
        ok: false,
        statusCode: 502,
        error: '视觉模型图片识别超时，请稍后重试或手动输入原话。',
      };
    }
    if (visionOutcome.reason === 'vision-unavailable' || visionOutcome.reason === 'no-vision-model') {
      return {
        ok: false,
        statusCode: 502,
        error: '当前系统不支持 Windows 离线 OCR；请配置支持图片的视觉模型，或手动输入原话。',
      };
    }
    return {
      ok: false,
      statusCode: 502,
      error: '视觉模型图片识别失败，请重试或手动输入原话。',
    };
  }
  return {
    ok: false,
    statusCode: winrtOutcome.statusCode ?? 502,
    error: winrtOutcome.error || OCR_FAILED_MESSAGE,
  };
}
