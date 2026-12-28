/**
 * Public, host-independent Node API for dsh-ypm-reply.
 *
 * The browser client is intentionally a separate single-file artifact.
 * Core code may import only node:* built-ins and relative core modules.
 */
export {
  MAX_INPUT_CHARS,
  REPLY_MARKER,
  EFFORT_OPTIONS,
  OCCASION_OPTIONS,
  TARGET_OPTIONS,
  isEffort,
  isOccasion,
  isTarget,
  PluginInputError,
  PluginFormatError,
  parseGeneratePayload,
  normalizeReply,
} from './contract.js';

export {
  EASTER_EGG_TRIGGER,
  SKILL_NAME,
  SKILL_NON_APPLICABLE_SECTIONS,
  hasEasterEggTrigger,
  buildSystemPrompt,
} from './prompt.js';

export {
  SKILLS_DIR,
  ASSET_FILES,
  loadAssets,
  ModelReplyError,
  describeModelFailure,
  collectReply,
} from './runtime.js';

export {
  MAX_TIMER_DELAY_MS,
  clampTimeoutMs,
} from './timeout.js';

export {
  MAX_OCR_IMAGE_BYTES,
  MAX_OCR_HTTP_BODY_BYTES,
  ALLOWED_OCR_MEDIA_TYPES,
  VISION_OCR_TIMEOUT_MS,
  WINRT_OCR_TIMEOUT_MS,
  OCR_SYSTEM_PROMPT,
  OCR_USER_PROMPT,
  OcrAbortedError,
  detectImageMediaType,
  parseOcrPayload,
  normalizeOcrText,
  normalizeModelModalities,
  hasVisionModalities,
  toProviderId,
  normalizeModelSelection,
  isUsableTextModelEntry,
  scanProviderModels,
  createModelScanner,
  resolveVisionModel,
  recognizeWithVision,
  recognizeWithWinRt,
  recognizeImage,
} from './ocr.js';
