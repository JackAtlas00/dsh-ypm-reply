// Public host entry. The thin DSH adapter lives under adapters/dsh-host/.
export {
  apply,
  inject,
  GENERATE_API_PATH,
  OCR_API_PATH,
  MAX_HTTP_BODY_BYTES,
  MAX_OCR_HTTP_BODY_BYTES,
  FALLBACK_MODEL_LOOKUP_TIMEOUT_MS,
  REQUEST_BODY_TIMEOUT_MS,
  OCR_REQUEST_BODY_TIMEOUT_MS,
  lookupFallbackModel,
  resolveFallbackModel,
} from './adapters/dsh-host/index.js';
