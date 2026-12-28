window.__ModuleLoader__.load({
  id: 'dsh-ypm-reply',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useId, useRef, useState } = React;

    const NS = 'dsh-ypm-reply';
    // Keep these protocol names in sync with index.js and the DSH slot contract.
    const PANEL_ID = 'ypm-reply';
    const COMMAND_NAME = 'ypm-reply';
    const SIDEBAR_SLOT_NAME = 'sidebar.panellist';
    const MAIN_SLOT_NAME = 'main';
    // These are origin-relative paths. apiUrl() anchors them to the current
    // app origin so a nested path or a custom Electron scheme cannot resolve
    // them against the wrong directory.
    const GENERATE_API_URL = 'ypm-reply-api/generate';
    const OCR_API_URL = 'ypm-reply-api/ocr';
    const REQUEST_TIMEOUT_MS = 180000;
    // Must cover the host's worst-case OCR path: up to 60 s body read,
    // 30 s vision model, and 20 s offline WinRT OCR. test/client.test.js
    // and test/host-plugin.test.js guard this budget relationship.
    const OCR_REQUEST_TIMEOUT_MS = 120000;
    // Keep in sync with MAX_INPUT_CHARS in lib/contract.js and MAX_OCR_IMAGE_BYTES
    // / ALLOWED_OCR_MEDIA_TYPES in lib/ocr.js; the browser bundle cannot import
    // host modules. test/client.test.js guards these values.
    const MAX_INPUT_CHARS = 20000;
    const MAX_OCR_IMAGE_BYTES = 10485760;
    const ALLOWED_OCR_MEDIA_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    const OCR_ACCEPT = ALLOWED_OCR_MEDIA_TYPES.join(',');
    // Typed-text input types treated as text-editing controls for paste routing
    // and OCR focus restoration. Non-text controls such as select, checkbox,
    // radio, button, and file inputs must not swallow image/text paste.
    const TEXT_ENTRY_INPUT_TYPES = Object.freeze([
      'text', 'search', 'tel', 'url', 'email', 'password', 'number',
    ]);
    const EDITABLE_ANCESTOR_SELECTOR = 'textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
    // Keep these three lists in sync with EFFORT_OPTIONS, OCCASION_OPTIONS,
    // and TARGET_OPTIONS in lib/contract.js. test/client.test.js compares the
    // rendered choices with the host contract.
    const EFFORT_OPTIONS = Object.freeze(['low', 'high']);
    const OCCASION_OPTIONS = Object.freeze(['group', 'private']);
    const TARGET_OPTIONS = Object.freeze(['A', 'B', 'C', 'D', 'E']);
    const DEFAULT_EFFORT = EFFORT_OPTIONS[0];
    const DEFAULT_OCCASION = OCCASION_OPTIONS[0];
    const DEFAULT_TARGET = TARGET_OPTIONS[0];

    const EFFORT_LABEL_KEYS = Object.freeze({ low: 'effortLow', high: 'effortHigh' });
    const OCCASION_LABEL_KEYS = Object.freeze({ group: 'occasionGroup', private: 'occasionPrivate' });
    const TARGET_LABEL_KEYS = Object.freeze({
      A: 'targetA',
      B: 'targetB',
      C: 'targetC',
      D: 'targetD',
      E: 'targetE',
    });

    const DICT = {
      zh: {
        launcher: '哈克回函',
        title: '哈克回函',
        subtitle: '把不得体的派活，回成体面、能直接发的话。',
        backToChat: '返回对话',
        effort: '推理档',
        effortLow: 'low',
        effortHigh: 'high',
        occasion: '发送场合',
        occasionGroup: '群聊',
        occasionPrivate: '私聊',
        target: '目标',
        targetA: 'A · 隐晦点题',
        targetB: 'B · 礼貌推掉',
        targetC: 'C · 拖一下',
        targetD: 'D · 改范围',
        targetE: 'E · 要资源',
        text: '对方原话',
        textPlaceholder: '粘贴那段不得体的派活或聊天原话，或直接粘贴/拖入截图…',
        textHint: '支持上传、粘贴或拖入聊天截图识别文字，识别后可编辑再点击「生成回函」。点击后会把原话发送给当前会话模型（无活跃会话时使用 DSH 默认模型）；不要填写真实姓名、工号、公司名或未打码敏感信息。',
        uploadImage: '上传图片',
        clearText: '清空原话',
        ocrDropHint: '松开鼠标以识别图片中的文字',
        ocrRecognizing: '正在识别图片文字…',
        ocrCancel: '取消识别',
        ocrCancelled: '已取消图片识别。',
        ocrClearPreview: '移除预览',
        ocrDoneVision: '视觉模型已识别，可编辑后生成',
        ocrDoneWinrt: '已自动回退本机离线 OCR 识别，可编辑后生成',
        ocrInvalidType: '仅支持 PNG、JPEG、WebP 或 GIF 格式的图片。',
        ocrEmptyImage: '图片文件为空，请重新选择。',
        ocrTooLarge: '图片超过 {maxMb} MiB 上限，请压缩或裁剪后再试。',
        ocrReadFailed: '无法读取该图片文件，请重试。',
        ocrFailed: '图片识别失败，请重试或手动输入。',
        ocrRemoteError: '图片识别失败：{message}',
        ocrEmptyResult: '未在图片中识别到可用文字，请更换更清晰的截图或手动输入。',
        ocrPreviewAlt: '待识别图片预览',
        generate: '生成回函',
        generating: '生成中…',
        cancel: '取消等待',
        cancelled: '已取消等待；旧请求若仍返回，结果会被忽略。表单会在它结束后解锁，也可以点「强制解锁」立即重新开始。',
        cancelledSettled: '已取消等待；旧请求的结果已被忽略。可以重新选择并生成。',
        forceUnlock: '强制解锁',
        forceConfirm: '确认强制解锁',
        forceUnlocked: '已强制解锁；旧请求如果之后返回，其结果会被忽略。',
        copy: '复制回复',
        copied: '已复制',
        result: '给可复制的人话',
        resultEmpty: '粘贴对方原话并点击「生成回函」，体面、可直接复制发送的回函会显示在这里。',
        errorTitle: '这次没生成成功',
        incomplete: '请先填写对方原话，再点击「生成回函」。',
        tooLong: '原话太长了（最多 {limit} 字），请截取要回复的那一段。',
        copyFailed: '复制失败，请选中结果文字后手动复制。',
        hint: '三项下拉默认选中首项，每次进入页面及每次生成成功后都会恢复首项；本次选择仅用于这一次请求，不会改动 DSH 全局或本会话的模型档位，也不会自动发送。',
        charCount: '{count} / {limit}',
        remoteError: '请求失败：{message}',
        requestFailed: '请求失败，请重试。',
        errorUnknown: 'DSH 没有返回可用的命令结果，请重试。',
        emptyResult: '模型没有返回可用回函，请重试。',
        requestTimeout: '请求超时，请稍后重试。',
        ocrTimeout: '图片识别超时，请重试或手动输入。',
        lastChoice: '本次选择：{choice}',
      },
      en: {
        launcher: "Hacker's Reply",
        title: "Hacker's Reply",
        subtitle: 'Turn a clumsy request into words you can send with dignity.',
        backToChat: 'Back to chat',
        effort: 'Reasoning effort',
        effortLow: 'low',
        effortHigh: 'high',
        occasion: 'Venue',
        occasionGroup: 'Group chat',
        occasionPrivate: 'Private chat',
        target: 'Goal',
        targetA: 'A · Point it out gently',
        targetB: 'B · Politely decline',
        targetC: 'C · Stall with a follow-up',
        targetD: 'D · Narrow the scope',
        targetE: 'E · Ask for resources',
        text: 'Their original wording',
        textPlaceholder: 'Paste the clumsy request or chat message, or paste/drop a screenshot here…',
        textHint: "Upload, paste, or drop a chat screenshot to extract text and edit it before clicking “Generate reply”. Clicking sends the wording to the current session model (or DSH's default model when no session is active). Do not include real names, employee IDs, company names, or unmasked sensitive info.",
        uploadImage: 'Upload image',
        clearText: 'Clear text',
        ocrDropHint: 'Drop image to extract text',
        ocrRecognizing: 'Extracting text from image…',
        ocrCancel: 'Cancel OCR',
        ocrCancelled: 'Image recognition cancelled.',
        ocrClearPreview: 'Remove preview',
        ocrDoneVision: 'Recognized by vision model. Edit if needed, then generate.',
        ocrDoneWinrt: 'Recognized via local offline OCR fallback. Edit if needed, then generate.',
        ocrInvalidType: 'Only PNG, JPEG, WebP, or GIF images are supported.',
        ocrEmptyImage: 'The image file is empty. Please choose another.',
        ocrTooLarge: 'Image exceeds the {maxMb} MiB limit. Compress or crop it and try again.',
        ocrReadFailed: 'Could not read the image file. Please try again.',
        ocrFailed: 'Image recognition failed. Please try again or type the wording manually.',
        ocrRemoteError: 'Image recognition failed: {message}',
        ocrEmptyResult: 'No readable text was found in the image. Try a clearer screenshot or type it manually.',
        ocrPreviewAlt: 'Image preview for OCR',
        generate: 'Generate reply',
        generating: 'Generating…',
        cancel: 'Cancel waiting',
        cancelled: 'Stopped waiting. Any late result is ignored. The form unlocks after the old request settles, or you can choose “Force unlock” to start again now.',
        cancelledSettled: 'Stopped waiting. The late result was ignored. You can adjust the options and generate again.',
        forceUnlock: 'Force unlock',
        forceConfirm: 'Confirm force unlock',
        forceUnlocked: 'Unlocked. If the old request returns later, its result will be ignored.',
        copy: 'Copy reply',
        copied: 'Copied',
        result: 'Copy-ready reply',
        resultEmpty: 'Paste their wording and click “Generate reply”. Your copy-ready reply will appear here.',
        errorTitle: 'This reply was not generated',
        incomplete: 'Enter their wording first before generating a reply.',
        tooLong: 'The pasted wording is too long ({limit} characters max). Trim it to the part you need answered.',
        copyFailed: 'Copy failed. Select the result text and copy it manually.',
        hint: "All three dropdowns default to their first option on open and reset after each reply. Choices apply to this request only; they do not change DSH defaults or session model settings, and nothing is sent automatically.",
        charCount: '{count} / {limit}',
        remoteError: 'Request failed: {message}',
        requestFailed: 'The request failed. Please try again.',
        errorUnknown: 'DSH returned no usable command result. Please try again.',
        emptyResult: 'The model returned no usable reply. Please try again.',
        requestTimeout: 'The request timed out. Please try again.',
        ocrTimeout: 'Image recognition timed out. Please try again or type the wording manually.',
        lastChoice: 'Used for this reply: {choice}',
      },
    };

    const CSS = `
.ypm-reply-page {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow-y: auto;
  padding: clamp(20px, 3.5vw, 36px) clamp(16px, 4vw, 40px);
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, #171717);
  font-family: var(--dsw-font-family, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif);
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  outline: none;
}
.ypm-reply-page * { box-sizing: border-box; }
.ypm-reply-page button:focus-visible,
.ypm-reply-page select:focus-visible,
.ypm-reply-page textarea:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #2563eb);
  outline-offset: 2px;
}
.ypm-reply-container {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.ypm-reply-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
}
.ypm-reply-title-group {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.ypm-reply-title-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.04)));
  color: var(--dsw-alias-label-primary, #171717);
}
.ypm-reply-heading { min-width: 0; }
.ypm-reply-title {
  margin: 0;
  color: var(--dsw-alias-label-primary, #171717);
  font-size: 20px;
  font-weight: 650;
  line-height: 1.3;
  letter-spacing: 0.01em;
}
.ypm-reply-subtitle {
  margin: 3px 0 0;
  color: var(--dsw-alias-label-secondary, #666b73);
  font-size: 13px;
  line-height: 1.45;
}
.ypm-reply-back {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
  border-radius: 9px;
  background: var(--dsw-alias-bg-elevated, transparent);
  color: var(--dsw-alias-label-primary, #171717);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.ypm-reply-back:hover {
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06));
}
.ypm-reply-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: 20px;
  align-items: start;
}
.ypm-reply-card {
  padding: 20px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  border-radius: 14px;
  background: var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-base, #ffffff));
  box-shadow: var(--dsw-shadow-lv1, 0 2px 10px rgba(0, 0, 0, 0.04));
}
.ypm-reply-selects {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 14px;
}
.ypm-reply-field { display: block; margin: 0 0 14px; }
.ypm-reply-selects .ypm-reply-field { margin-bottom: 0; }
.ypm-reply-label {
  display: block;
  margin: 0 0 5px;
  color: var(--dsw-alias-label-primary, #171717);
  font-size: 12px;
  font-weight: 600;
}
.ypm-reply-select,
.ypm-reply-textarea {
  display: block;
  width: 100%;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
  border-radius: 9px;
  background: var(--dsw-alias-bg-base, #ffffff);
  color: var(--dsw-alias-label-primary, #171717);
  font: inherit;
  font-size: 13px;
}
.ypm-reply-select { height: 36px; padding: 0 10px; }
.ypm-reply-select:disabled,
.ypm-reply-textarea:disabled { opacity: 0.62; cursor: not-allowed; }
.ypm-reply-textarea {
  min-height: 180px;
  max-height: 420px;
  padding: 10px 12px;
  line-height: 1.6;
  resize: vertical;
}
.ypm-reply-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.ypm-reply-field-head .ypm-reply-label {
  margin: 0;
}
.ypm-reply-field-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ypm-reply-tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
  border-radius: 7px;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, #171717);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
}
.ypm-reply-tool-btn:hover:not(:disabled) {
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06));
}
.ypm-reply-tool-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.ypm-reply-file-input {
  display: none;
}
.ypm-reply-dropzone {
  position: relative;
  border-radius: 9px;
}
.ypm-reply-dropzone.dragging .ypm-reply-textarea {
  border-color: var(--dsw-alias-brand-primary, #2563eb);
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.16);
}
.ypm-reply-drop-banner {
  margin: 6px 0 0;
  padding: 6px 10px;
  border: 1px dashed var(--dsw-alias-brand-primary, #2563eb);
  border-radius: 8px;
  background: rgba(37, 99, 235, 0.06);
  color: var(--dsw-alias-brand-primary, #2563eb);
  font-size: 12px;
}
.ypm-reply-ocr-bar {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  border-radius: 9px;
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.03));
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ypm-reply-ocr-preview {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.ypm-reply-preview-img {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  object-fit: cover;
}
.ypm-reply-preview-meta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ypm-reply-preview-name {
  color: var(--dsw-alias-label-primary, #171717);
  font-size: 12px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ypm-reply-ocr-status {
  margin: 0;
  color: var(--dsw-alias-label-secondary, #666b73);
  font-size: 12px;
  line-height: 1.45;
}
.ypm-reply-ocr-error {
  margin: 0;
  color: var(--dsw-alias-label-error, #b42318);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.ypm-reply-ocr-cancel,
.ypm-reply-preview-clear {
  flex: 0 0 auto;
  padding: 4px 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #666b73);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.ypm-reply-ocr-cancel:hover,
.ypm-reply-preview-clear:hover:not(:disabled) {
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, #171717);
}
.ypm-reply-preview-clear:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.ypm-reply-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 6px;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 11px;
  line-height: 1.45;
}
.ypm-reply-count { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.ypm-reply-count.over { color: var(--dsw-alias-label-error, #b42318); font-weight: 600; }
.ypm-reply-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ypm-reply-submit {
  display: block;
  width: 100%;
  min-height: 38px;
  padding: 8px 16px;
  border: 0;
  border-radius: 9px;
  background: var(--dsw-alias-brand-primary, #2563eb);
  color: #ffffff;
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}
.ypm-reply-submit:hover:not(:disabled) { filter: brightness(0.94); }
.ypm-reply-submit:disabled { opacity: 0.48; cursor: not-allowed; }
.ypm-reply-cancel,
.ypm-reply-force {
  display: block;
  width: 100%;
  padding: 6px 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #666b73);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  text-decoration: underline;
}
.ypm-reply-cancel:hover,
.ypm-reply-force:hover {
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, #171717);
}
.ypm-reply-incomplete {
  margin: 8px 0 0;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 12px;
  line-height: 1.45;
}
.ypm-reply-hint {
  margin: 12px 0 0;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 11px;
  line-height: 1.5;
}
.ypm-reply-output-pane {
  min-height: 260px;
  display: flex;
  flex-direction: column;
}
.ypm-reply-result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.ypm-reply-result-title {
  color: var(--dsw-alias-label-primary, #171717);
  font-size: 13px;
  font-weight: 650;
}
.ypm-reply-copy {
  flex: 0 0 auto;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-primary, #171717);
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
}
.ypm-reply-copy:hover { background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06)); }
.ypm-reply-error {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid rgba(180, 35, 24, 0.28);
  border-radius: 9px;
  background: rgba(180, 35, 24, 0.08);
  color: var(--dsw-alias-label-error, #b42318);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ypm-reply-notice {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  border-radius: 9px;
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.04));
  color: var(--dsw-alias-label-secondary, #666b73);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ypm-reply-empty {
  margin: 0;
  padding: 28px 14px;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.14));
  border-radius: 10px;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 12px;
  line-height: 1.6;
  text-align: center;
}
.ypm-reply-result {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ypm-reply-copy-note {
  margin: 0;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 11px;
}
.ypm-reply-copy-note.failed { color: var(--dsw-alias-label-error, #b42318); }
.ypm-reply-result-text {
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  border-radius: 10px;
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.035));
  color: var(--dsw-alias-label-primary, #171717);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}
@media (max-width: 860px) {
  .ypm-reply-workspace {
    grid-template-columns: 1fr;
  }
  .ypm-reply-output-pane {
    min-height: 0;
  }
}
@media (max-width: 560px) {
  .ypm-reply-header {
    flex-direction: column;
    align-items: stretch;
  }
  .ypm-reply-selects {
    grid-template-columns: 1fr;
  }
  .ypm-reply-card {
    padding: 16px;
  }
}
`;

    // Official Lucide "feather" icon (ISC License, https://lucide.dev/icons/feather).
    // Must return a pure <svg> element directly for sidebar.panellist compatibility.
    function FeatherIcon({ size = 18, active } = {}) {
      const px = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : 18;
      return h('svg', {
        width: px,
        height: px,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: active ? 2.1 : 1.85,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('path', { d: 'M14.086 18.412A2 2 0 0 1 12.67 19H5v-7.672a2 2 0 0 1 .586-1.414L11.75 3.75a6 6 0 1 1 8.49 8.49z' }),
        h('path', { d: 'M16 8 2 22' }),
        h('path', { d: 'M17.488 15H9' }),
      );
    }

    function normalizeDraft(value) {
      return String(value ?? '').replace(/\r\n?/g, '\n').trim();
    }

    function textLength(value) {
      if (value.length > MAX_INPUT_CHARS * 2) return MAX_INPUT_CHARS + 1;
      let count = 0;
      for (const _codePoint of value) {
        if (++count > MAX_INPUT_CHARS) return count;
      }
      return count;
    }

    function reasonText(value) {
      if (typeof value === 'string') return value.trim().length > 0 ? value : '';
      if (value === null || value === undefined) return '';
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
      if (typeof value.message === 'string' && value.message.trim().length > 0) return value.message;
      if (typeof value.message === 'number' && Number.isFinite(value.message)) return String(value.message);
      if (typeof value.code === 'string' && value.code.trim().length > 0) return value.code;
      if (typeof value.code === 'number' && Number.isFinite(value.code)) return String(value.code);
      return '';
    }

    function safeText(value) {
      const raw = String(value ?? '');
      const wasTruncated = raw.length > 520;
      let head = wasTruncated ? raw.slice(0, 520) : raw;
      if (wasTruncated) {
        const last = head.charCodeAt(head.length - 1);
        if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1);
      }
      const text = head.replace(/\s+/gu, ' ').trim();
      if (text.length <= 260) return wasTruncated ? `${text}…` : text;
      const chars = Array.from(text);
      if (chars.length > 260) return `${chars.slice(0, 260).join('')}…`;
      return wasTruncated ? `${text}…` : text;
    }

    // Shared by the OCR and HTTP generate paths. A server-supplied error wins,
    // then a non-2xx status, and the caller's pre-translated fallback last.
    function readHttpError(response, body, fallback) {
      if (typeof body?.error === 'string' && body.error.trim().length > 0) {
        return { source: 'body', message: safeText(body.error) };
      }
      if (!response?.ok && response?.status) {
        return { source: 'status', message: `HTTP ${response.status}` };
      }
      return { source: 'fallback', message: fallback };
    }

    // Shared by the HTTP generate and OCR paths: POST JSON, parse the reply
    // defensively, and return both parts so each caller keeps its own error
    // wording. Timeout and cancellation policies stay outside this helper.
    async function postJson(path, payload, { signal } = {}) {
      const response = await fetch(apiUrl(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        ...(signal ? { signal } : {}),
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return { response, body };
    }

    async function writeClipboard(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text);
          return;
        } catch {
          // Fall through to the selection-based fallback when the Clipboard API
          // is unavailable in the current browser context, for example plain HTTP.
        }
      }
      // Capture focus only when the fallback actually begins; the user may
      // have moved focus while an asynchronous clipboard attempt was pending.
      const previousFocus = document.activeElement;
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      area.style.top = '0';
      document.body.appendChild(area);
      area.focus();
      area.select();
      let ok = false;
      try {
        ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      } finally {
        area.remove();
        previousFocus?.focus?.();
      }
      if (!ok) throw new Error('copy failed');
    }

    function bytesToBase64(bytes) {
      const chunkSize = 0x4000;
      const parts = [];
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
        parts.push(String.fromCharCode.apply(null, slice));
      }
      return btoa(parts.join(''));
    }

    async function readFileAsBase64(file) {
      if (typeof FileReader === 'function' && (typeof Blob === 'undefined' || file instanceof Blob)) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('read failed'));
          reader.onabort = () => reject(new Error('read failed'));
          reader.onload = () => {
            const raw = typeof reader.result === 'string' ? reader.result : '';
            const match = /^data:[^,]*;base64,([A-Za-z0-9+/=]+)$/u.exec(raw);
            if (!match) reject(new Error('read failed'));
            else resolve(match[1]);
          };
          reader.readAsDataURL(file);
        });
      }
      if (typeof file?.arrayBuffer === 'function') {
        const buffer = await file.arrayBuffer();
        return bytesToBase64(new Uint8Array(buffer));
      }
      throw new Error('read failed');
    }

    function extractPastedImage(clipboardData) {
      const items = clipboardData?.items;
      if (items && typeof items.length === 'number') {
        for (let index = 0; index < items.length; index += 1) {
          const item = items[index];
          if (item?.kind === 'file' && /^image\//iu.test(String(item.type ?? ''))) {
            const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
            if (file) return file;
          }
        }
      }
      const files = clipboardData?.files;
      if (files && typeof files.length === 'number') {
        for (let index = 0; index < files.length; index += 1) {
          const file = files[index];
          if (file && /^image\//iu.test(String(file.type ?? ''))) return file;
        }
      }
      return null;
    }

    function hasDraggedFiles(dataTransfer) {
      if (!dataTransfer) return false;
      const files = dataTransfer.files;
      if (files && typeof files.length === 'number' && files.length > 0) return true;
      const types = dataTransfer.types;
      if (types) {
        if (typeof types.includes === 'function' && types.includes('Files')) return true;
        if (typeof types.length === 'number' && Array.from(types).includes('Files')) return true;
      }
      const items = dataTransfer.items;
      if (items && typeof items.length === 'number') {
        for (let index = 0; index < items.length; index += 1) {
          if (items[index]?.kind === 'file') return true;
        }
      }
      return false;
    }

    function extractDroppedFile(dataTransfer) {
      const files = dataTransfer?.files;
      if (files && typeof files.length === 'number' && files.length > 0) {
        return files[0] ?? null;
      }
      const items = dataTransfer?.items;
      if (items && typeof items.length === 'number') {
        for (let index = 0; index < items.length; index += 1) {
          const item = items[index];
          if (item?.kind === 'file') {
            const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
            if (file) return file;
          }
        }
      }
      return null;
    }

    function apiUrl(path) {
      if (typeof location === 'object' && location !== null
        && typeof location.origin === 'string' && location.origin.length > 0
        && location.origin !== 'null') {
        return `${location.origin.replace(/\/+$/u, '')}/${path}`;
      }
      return path;
    }

    function timeoutError() {
      const error = new Error('YPM_REQUEST_TIMEOUT');
      error.code = 'YPM_REQUEST_TIMEOUT';
      return error;
    }

    async function withTimeout(promise, ms) {
      if (typeof setTimeout !== 'function') return promise;
      let timer;
      try {
        return await Promise.race([
          promise,
          new Promise((_resolve, reject) => {
            timer = setTimeout(() => reject(timeoutError()), ms);
            if (timer && typeof timer.unref === 'function') timer.unref();
          }),
        ]);
      } finally {
        if (typeof clearTimeout === 'function') clearTimeout(timer);
      }
    }

    function selectActiveSessionId(sessions) {
      const byId = sessions?.byId;
      if (!byId) return undefined;
      let rows;
      if (Array.isArray(byId)) {
        rows = byId;
      } else if (typeof byId === 'object'
        && typeof byId.get === 'function' && typeof byId.values === 'function') {
        rows = Array.from(byId.values());
      } else if (typeof byId === 'object') {
        rows = Object.values(byId);
      } else {
        return undefined;
      }
      // SessionListState has no "current" id: DSH's own sidebar, title, and
      // shortcuts use retainedBy.mainView to identify the viewed session.
      const active = rows.find((candidate) => (candidate?.retainedBy?.mainView ?? 0) > 0);
      return typeof active?.id === 'string' && active.id.length > 0 ? active.id : undefined;
    }

    function useNoSessions() {
      return undefined;
    }

    function isTextEntryInput(node) {
      if (!node || typeof node !== 'object') return false;
      const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
      if (tag !== 'INPUT') return false;
      const type = typeof node.type === 'string' && node.type.length > 0
        ? node.type.toLowerCase()
        : 'text';
      return TEXT_ENTRY_INPUT_TYPES.includes(type);
    }

    // Text-editing controls keep native browser paste and keep focus after OCR
    // finishes: textarea, text-entry inputs, and contentEditable hosts. Select,
    // checkbox, radio, button, and file inputs are intentionally excluded.
    function isTextEditingTarget(target) {
      if (!target || typeof target !== 'object') return false;
      const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
      if (tag === 'TEXTAREA') return true;
      if (isTextEntryInput(target)) return true;
      if (target.isContentEditable === true) return true;
      if (typeof target.closest !== 'function') return false;
      if (target.closest(EDITABLE_ANCESTOR_SELECTOR)) return true;
      const ancestorInput = target.closest('input');
      return Boolean(ancestorInput && isTextEntryInput(ancestorInput));
    }

    function isEventOutsidePage(page, event) {
      const target = event?.target;
      if (!page || !target) return true;
      if (target === page) return false;
      return typeof page.contains === 'function' ? !page.contains(target) : true;
    }

    // Single append rule shared by OCR results and text pasted outside an
    // editable control: an empty draft takes the new text as-is, otherwise
    // trailing newlines are trimmed and the addition starts on a fresh line.
    function appendDraft(previous, addition) {
      return previous.trim().length === 0
        ? addition
        : `${previous.replace(/\n+$/u, '')}\n${addition}`;
    }

    function registerStyle() {
      if (typeof document === 'undefined' || !document.head) return () => {};
      const existing = typeof document.head.querySelector === 'function'
        ? document.head.querySelector('style[data-ypm-reply="style"]')
        : null;
      let style = existing;
      if (!style) {
        style = document.createElement('style');
        style.setAttribute('data-ypm-reply', 'style');
        document.head.appendChild(style);
      }
      style.textContent = CSS;
      style.__ypmReplyStyleRefs = (Number(style.__ypmReplyStyleRefs) || 0) + 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        style.__ypmReplyStyleRefs = Math.max(0, (Number(style.__ypmReplyStyleRefs) || 0) - 1);
        if (style.__ypmReplyStyleRefs === 0) style.remove();
      };
    }

    function ReplyPage({ useSessions, t, remote, onBack }) {
      // The main slot receives DSH's useSessions hook; apply() normalizes a
      // missing prop to the stable useNoSessions fallback outside this render.
      const activeSessionId = useSessions(selectActiveSessionId);
      const [effort, setEffort] = useState(DEFAULT_EFFORT);
      const [occasion, setOccasion] = useState(DEFAULT_OCCASION);
      const [target, setTarget] = useState(DEFAULT_TARGET);
      const [draft, setDraft] = useState('');
      const [busy, setBusy] = useState(false);
      const [ocrBusy, setOcrBusy] = useState(false);
      const [ocrStatus, setOcrStatus] = useState('');
      const [ocrError, setOcrError] = useState('');
      const [preview, setPreview] = useState(null);
      const [dragging, setDragging] = useState(false);
      const [error, setError] = useState('');
      const [errorTone, setErrorTone] = useState('error');
      const [forceConfirm, setForceConfirm] = useState(false);
      const [result, setResult] = useState('');
      const [lastChoice, setLastChoice] = useState(null);
      const [copyState, setCopyState] = useState('');
      const pageRef = useRef(null);
      const textareaRef = useRef(null);
      const dropzoneRef = useRef(null);
      const fileInputRef = useRef(null);
      const requestTokenRef = useRef(0);
      const ocrTokenRef = useRef(0);
      const copyTokenRef = useRef(0);
      const abortControllerRef = useRef(null);
      const ocrAbortControllerRef = useRef(null);
      const previewUrlRef = useRef(null);
      const busyRef = useRef(false);
      const ocrBusyRef = useRef(false);
      const cancelledRef = useRef(false);
      const wasBusyRef = useRef(false);
      const wasOcrBusyRef = useRef(false);
      const mountedRef = useRef(true);
      const uid = useId();
      const titleId = `${uid}-title`;
      const normalized = normalizeDraft(draft);
      const count = textLength(normalized);
      const tooLong = count > MAX_INPUT_CHARS;
      // The three selects only ever hold one of their rendered option values
      // (all non-empty, with defaults and resets to the first option), so the
      // only real completeness condition is a non-empty normalized draft.
      const complete = normalized.length > 0;
      const formLocked = busy || ocrBusy;
      const canSubmit = complete && !tooLong && !formLocked;

      useEffect(() => {
        const wasLocked = wasBusyRef.current;
        wasBusyRef.current = busy;
        if (!wasLocked || busy) return;
        const page = pageRef.current;
        if (!page) return;
        const active = document.activeElement;
        const onBody = active === null || active === undefined
          || active === document.body || active === document.documentElement;
        const inside = typeof page.contains === 'function'
          && active !== null && active !== undefined && page.contains(active);
        if (onBody || inside) page.focus?.();
      }, [busy]);

      useEffect(() => {
        const wasLocked = wasOcrBusyRef.current;
        wasOcrBusyRef.current = ocrBusy;
        if (!wasLocked || ocrBusy) return;
        const active = document.activeElement;
        const onBody = active === null || active === undefined
          || active === document.body || active === document.documentElement;
        const page = pageRef.current;
        const insidePage = page !== null && page !== undefined
          && active !== null && active !== undefined
          && (active === page
            || (typeof page.contains === 'function' && page.contains(active)));
        // OCR can finish while focus is still on the page itself (<main>) or
        // on a non-text control inside it (for example the upload button after
        // a drag/drop or pasted image). Move focus to the textarea so a
        // following Escape hits the draft protection instead of leaving the
        // page. External host focus and text-editing controls keep their focus.
        if (onBody || (insidePage && !isTextEditingTarget(active))) {
          textareaRef.current?.focus?.();
        }
      }, [ocrBusy]);

      useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
          requestTokenRef.current += 1;
          ocrTokenRef.current += 1;
          copyTokenRef.current += 1;
          abortControllerRef.current?.abort();
          abortControllerRef.current = null;
          ocrAbortControllerRef.current?.abort();
          ocrAbortControllerRef.current = null;
          if (previewUrlRef.current && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(previewUrlRef.current);
          }
          previewUrlRef.current = null;
        };
      }, []);

      // When the reply page opens (or remounts after returning to it), move
      // focus from the host launcher/chrome onto the page itself so keyboard
      // shortcuts such as Ctrl+V work immediately. tabIndex -1 lets <main>
      // accept focus without entering the Tab order; an element that already
      // has focus inside the page keeps it.
      useEffect(() => {
        const page = pageRef.current;
        if (!page) return;
        const active = document.activeElement;
        const inside = active !== null && active !== undefined
          && typeof page.contains === 'function' && page.contains(active);
        if (!inside) page.focus?.();
      }, []);

      const markEdited = useCallback(() => {
        copyTokenRef.current += 1;
        setError('');
        setOcrError('');
        setResult('');
        setLastChoice(null);
        setCopyState('');
      }, []);

      const revokeCurrentPreview = useCallback(() => {
        const previous = previewUrlRef.current;
        if (previous && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(previous);
        }
        previewUrlRef.current = null;
      }, []);

      const replacePreview = useCallback((nextUrl, nextName) => {
        revokeCurrentPreview();
        if (nextUrl) {
          previewUrlRef.current = nextUrl;
          setPreview({ url: nextUrl, name: String(nextName ?? '') });
        } else {
          setPreview(null);
        }
      }, [revokeCurrentPreview]);

      // Shared failure path for OCR prechecks and file-read failures: release
      // the busy state, optionally drop the preview and any previous status,
      // then show the error for this failure. Precheck failures keep the
      // previous preview because it still matches the existing draft; read
      // failures drop the new preview. Remote-request failures deliberately
      // keep the preview so another attempt can still use it.
      const failOcr = useCallback((message, { dropPreview = true } = {}) => {
        ocrBusyRef.current = false;
        setOcrBusy(false);
        if (dropPreview) replacePreview(null);
        setOcrStatus('');
        setOcrError(message);
      }, [replacePreview]);

      const recognizeImageFile = useCallback(async (file) => {
        if (!file || busyRef.current || ocrBusyRef.current) return;
        const mediaType = String(file.type ?? '').trim().toLowerCase();
        if (!ALLOWED_OCR_MEDIA_TYPES.includes(mediaType)) {
          return failOcr(t('ocrInvalidType'), { dropPreview: false });
        }
        const size = Number(file.size);
        if (!Number.isFinite(size) || size <= 0) {
          return failOcr(t('ocrEmptyImage'), { dropPreview: false });
        }
        if (size > MAX_OCR_IMAGE_BYTES) {
          return failOcr(t('ocrTooLarge', { maxMb: Math.round(MAX_OCR_IMAGE_BYTES / (1024 * 1024)) }), { dropPreview: false });
        }

        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          replacePreview(URL.createObjectURL(file), file.name);
        } else {
          replacePreview(null);
        }

        const token = ocrTokenRef.current + 1;
        ocrTokenRef.current = token;
        ocrBusyRef.current = true;
        setOcrBusy(true);
        setOcrError('');
        setOcrStatus('');

        let dataBase64;
        try {
          dataBase64 = await readFileAsBase64(file);
        } catch {
          if (!mountedRef.current || ocrTokenRef.current !== token) return;
          return failOcr(t('ocrReadFailed'));
        }

        if (!mountedRef.current || ocrTokenRef.current !== token) return;

        if (typeof fetch !== 'function') {
          ocrBusyRef.current = false;
          setOcrBusy(false);
          setOcrError(t('ocrFailed'));
          return;
        }

        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        ocrAbortControllerRef.current = controller;

        let response;
        let body = null;
        try {
          const request = postJson(OCR_API_URL, {
            dataBase64,
            mediaType,
            ...(typeof file.name === 'string' && file.name.trim().length > 0 ? { name: file.name } : {}),
          }, controller ? { signal: controller.signal } : {});
          const result = await withTimeout(request, OCR_REQUEST_TIMEOUT_MS);
          response = result.response;
          body = result.body;
        } catch (failure) {
          if (!mountedRef.current || ocrTokenRef.current !== token) return;
          ocrBusyRef.current = false;
          ocrAbortControllerRef.current = null;
          setOcrBusy(false);
          const ocrTimedOut = failure?.code === 'YPM_REQUEST_TIMEOUT';
          if (ocrTimedOut) {
            controller?.abort?.();
            setOcrError(t('ocrTimeout'));
            return;
          }
          const msg = safeText(reasonText(failure));
          setOcrError(msg ? t('ocrRemoteError', { message: msg }) : t('ocrFailed'));
          return;
        }

        if (!mountedRef.current || ocrTokenRef.current !== token) return;
        ocrBusyRef.current = false;
        ocrAbortControllerRef.current = null;
        setOcrBusy(false);

        if (!response.ok || !body || body.ok !== true) {
          const failure = readHttpError(response, body, t('ocrFailed'));
          setOcrError(failure.source === 'fallback'
            ? failure.message
            : t('ocrRemoteError', { message: failure.message }));
          return;
        }

        const recognized = typeof body.text === 'string'
          ? body.text.replace(/\r\n?/gu, '\n').trim()
          : '';
        if (recognized.length === 0) {
          setOcrError(t('ocrEmptyResult'));
          return;
        }

        setDraft((previous) => appendDraft(previous, recognized));
        markEdited();
        setOcrStatus(body.engine === 'winrt-ocr' ? t('ocrDoneWinrt') : t('ocrDoneVision'));
      }, [failOcr, markEdited, replacePreview, t]);

      // Paste aimed at a non-editable area (the focused page itself, a select
      // or non-text input, the document body, or host chrome outside the page).
      // There is no native text insertion in those places, so route the
      // clipboard into the draft: an image-only clipboard starts OCR, text
      // appends to the draft and moves focus back to the textarea. Normal
      // browser paste inside text-editing controls never reaches this function.
      const handleNonEditablePaste = useCallback((event) => {
        const imageFile = extractPastedImage(event?.clipboardData);
        const plainText = event?.clipboardData?.getData?.('text/plain');
        const text = typeof plainText === 'string' ? plainText : '';
        if (imageFile && text.trim().length === 0) {
          if (busyRef.current || ocrBusyRef.current) return undefined;
          event?.preventDefault?.();
          return recognizeImageFile(imageFile);
        }
        if (text.trim().length === 0) return undefined;
        if (busyRef.current || ocrBusyRef.current) return undefined;
        event?.preventDefault?.();
        setDraft((previous) => appendDraft(previous, text));
        markEdited();
        textareaRef.current?.focus?.();
        return undefined;
      }, [markEdited, recognizeImageFile]);

      const latestDocumentHandlersRef = useRef({
        hasDraft: complete,
        onBack,
        handleNonEditablePaste,
      });

      useEffect(() => {
        latestDocumentHandlersRef.current = {
          hasDraft: complete,
          onBack,
          handleNonEditablePaste,
        };
      }, [complete, onBack, handleNonEditablePaste]);

      // The main slot only covers the reply page itself. DSH's sidebar, title
      // bar, and other host chrome sit outside it, so a file or link dropped
      // there would still navigate the Electron document away while this page
      // is mounted. Guard dragover/drop at the document level in the capture
      // phase and consume only events whose target is outside the page; events
      // inside the page keep flowing through the existing main/textarea
      // handlers without being intercepted twice.
      useEffect(() => {
        if (typeof document === 'undefined'
          || typeof document.addEventListener !== 'function'
          || typeof document.removeEventListener !== 'function') {
          return undefined;
        }
        function guardDragEvent(event) {
          if (isEventOutsidePage(pageRef.current, event)) event?.preventDefault?.();
        }
        document.addEventListener('dragover', guardDragEvent, true);
        document.addEventListener('drop', guardDragEvent, true);
        return () => {
          document.removeEventListener('dragover', guardDragEvent, true);
          document.removeEventListener('drop', guardDragEvent, true);
        };
      }, []);

      // Focus may sit on host chrome outside <main> when the user presses
      // Ctrl+V or Escape (for example right after clicking the sidebar entry
      // or dropping a file). Route pastes aimed outside the page into the same
      // draft/OCR handling the page uses, and restore the old Escape-to-leave
      // behavior: Escape from inside the page or from the document body calls
      // onBack, mirroring the "Back to chat" button and the removed panel.
      // While the draft is non-empty, keep Escape local no matter which control
      // in the page holds focus. Focus can sit on selects, buttons, or the
      // page itself after mount, generation, or OCR, so limiting the guard to
      // text controls would let one Escape unmount the page and silently lose
      // the draft or an in-flight result. Text-editing paste targets and events
      // inside the page keep their own paste handlers so normal browser paste
      // in the textarea/host text controls is never hijacked.
      // Listeners mount once and read the latest draft/callback state from
      // latestDocumentHandlersRef so typing never churns document listeners.
      useEffect(() => {
        if (typeof document === 'undefined'
          || typeof document.addEventListener !== 'function'
          || typeof document.removeEventListener !== 'function') {
          return undefined;
        }
        function onDocumentPaste(event) {
          if (!isEventOutsidePage(pageRef.current, event)) return undefined;
          if (isTextEditingTarget(event?.target)) return undefined;
          return latestDocumentHandlersRef.current.handleNonEditablePaste(event);
        }
        function onDocumentKeyDown(event) {
          if (event?.defaultPrevented || event?.isComposing || event?.keyCode === 229) return;
          if (event?.key !== 'Escape') return;
          const page = pageRef.current;
          if (!page) return;
          const target = event?.target;
          const inPage = target !== null && target !== undefined
            && (target === page
              || (typeof page.contains === 'function' && page.contains(target)));
          const onBody = target === document.body || target === document.documentElement;
          const { hasDraft, onBack: leavePage } = latestDocumentHandlersRef.current;
          if (hasDraft) return;
          if (inPage || onBody) leavePage?.();
        }
        document.addEventListener('paste', onDocumentPaste, true);
        document.addEventListener('keydown', onDocumentKeyDown);
        return () => {
          document.removeEventListener('paste', onDocumentPaste, true);
          document.removeEventListener('keydown', onDocumentKeyDown);
        };
      }, []);

      function clearPreview() {
        if (ocrBusyRef.current) return;
        replacePreview(null);
        setOcrStatus('');
        setOcrError('');
      }

      function clearDraft() {
        if (busyRef.current || ocrBusyRef.current) return;
        setDraft('');
        markEdited();
        setOcrStatus('');
        setOcrError('');
      }

      function cancelOcr() {
        if (!ocrBusyRef.current) return;
        ocrTokenRef.current += 1;
        ocrBusyRef.current = false;
        ocrAbortControllerRef.current?.abort();
        ocrAbortControllerRef.current = null;
        setOcrBusy(false);
        setOcrError('');
        setOcrStatus(t('ocrCancelled'));
      }

      function handleFileChange(event) {
        const file = event?.target?.files?.[0] ?? null;
        if (event?.target) event.target.value = '';
        if (file) return recognizeImageFile(file);
        return undefined;
      }

      function handlePaste(event) {
        if (busyRef.current || ocrBusyRef.current) return undefined;
        const imageFile = extractPastedImage(event?.clipboardData);
        if (!imageFile) return undefined;
        const plainText = event?.clipboardData?.getData?.('text/plain');
        if (typeof plainText === 'string' && plainText.trim().length > 0) return undefined;
        event?.preventDefault?.();
        return recognizeImageFile(imageFile);
      }

      function handlePagePaste(event) {
        if (isTextEditingTarget(event?.target)) return undefined;
        return handleNonEditablePaste(event);
      }

      function handleDragOver(event) {
        if (event?.dataTransfer && !hasDraggedFiles(event.dataTransfer)) return;
        event?.preventDefault?.();
        if (!busyRef.current && !ocrBusyRef.current) setDragging(true);
      }

      function handleDragLeave(event) {
        if (event?.currentTarget?.contains?.(event?.relatedTarget)) return;
        // Moving from the dropzone into a blank area of the same page is not
        // really leaving the drag target: the page still accepts the drop and
        // runs OCR, so keep the highlight until the pointer leaves the page or
        // the drag ends there. A null relatedTarget keeps clearing as before.
        const page = pageRef.current;
        const related = event?.relatedTarget;
        if (page && related && typeof page.contains === 'function' && page.contains(related)) return;
        setDragging(false);
      }

      function handleDrop(event, preventDefaultForAnyDrop = false) {
        setDragging(false);
        const droppedFile = extractDroppedFile(event?.dataTransfer);
        if (preventDefaultForAnyDrop || droppedFile || hasDraggedFiles(event?.dataTransfer)) {
          event?.preventDefault?.();
        }
        if (droppedFile) return recognizeImageFile(droppedFile);
        return undefined;
      }

      function isInsideDropzone(event) {
        return Boolean(dropzoneRef.current && event?.target && dropzoneRef.current.contains?.(event.target));
      }

      // The textarea container handles the normal path. A screenshot dropped
      // anywhere else on the fullscreen page must not navigate/replace the
      // Electron document; route those drops through the same OCR handler.
      function handlePageDragOver(event) {
        // While either form action is locked the textarea is disabled, so the
        // dropzone no longer handles text/URI drags either. Keep consuming
        // drags inside it as well, otherwise Electron may navigate natively.
        if (isInsideDropzone(event) && !busyRef.current && !ocrBusyRef.current) return;
        // DnD 规范要求 dragover 先被 cancel，浏览器才会派发 drop；非文件内容
        //（链接/URI 等）不会被 handleDragOver 的常规路径拦截，因此页面级
        // dragover 必须先 preventDefault，否则 Electron 仍会执行默认导航。
        event?.preventDefault?.();
        handleDragOver(event);
      }

      function handlePageDragLeave(event) {
        if (!isInsideDropzone(event)) handleDragLeave(event);
      }

      function handlePageDrop(event) {
        // Any drop outside the dropzone (including links/URIs) is consumed by
        // the page so Electron cannot navigate the document away from YPM.
        // Drops inside a locked dropzone are consumed too for the same reason;
        // recognizeImageFile rejects them while busy/ocrBusy without starting OCR.
        if (!isInsideDropzone(event) || busyRef.current || ocrBusyRef.current) handleDrop(event, true);
      }

      function failureText(message) {
        return `${t('errorTitle')}\n${message}`;
      }

      function formatRequestError(message) {
        const text = safeText(message);
        return failureText(text ? t('remoteError', { message: text }) : t('requestFailed'));
      }

      function settleCancelled() {
        cancelledRef.current = false;
        setForceConfirm(false);
        setErrorTone('notice');
        setError(t('cancelledSettled'));
      }

      function cancelWaiting() {
        if (!busyRef.current) return;
        cancelledRef.current = true;
        setForceConfirm(false);
        setErrorTone('notice');
        setError(t('cancelled'));
        abortControllerRef.current?.abort();
      }

      function forceUnlock() {
        if (!busyRef.current) return;
        requestTokenRef.current += 1;
        cancelledRef.current = false;
        busyRef.current = false;
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setForceConfirm(false);
        setBusy(false);
        setErrorTone('notice');
        setError(t('forceUnlocked'));
      }

      async function runViaCommand(sessionId, request) {
        const line = `/${COMMAND_NAME} ${JSON.stringify(request)}`;
        const response = await remote.commands.execute(sessionId, line, []);
        if (!response) {
          return { ok: false, error: failureText(t('errorUnknown')) };
        }
        if (response.ok !== true) {
          return { ok: false, error: formatRequestError(reasonText(response?.error)) };
        }
        const commandResult = response.value?.result;
        if (!commandResult) {
          return { ok: false, error: failureText(t('errorUnknown')) };
        }
        if (commandResult.kind !== 'success') {
          const message = safeText(commandResult.text) || t('errorUnknown');
          return { ok: false, error: failureText(message) };
        }
        const reply = typeof commandResult.text === 'string' ? commandResult.text : '';
        if (reply.trim().length === 0) {
          return { ok: false, error: failureText(t('emptyResult')) };
        }
        return { ok: true, reply };
      }

      async function runViaHttp(request) {
        if (typeof fetch !== 'function') {
          return { ok: false, error: failureText(t('requestFailed')) };
        }
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        abortControllerRef.current = controller;
        const { response, body } = await postJson(
          GENERATE_API_URL,
          request,
          controller ? { signal: controller.signal } : {},
        );
        if (!response.ok) {
          const failure = readHttpError(response, body, '');
          if (failure.source === 'body') return { ok: false, error: failureText(failure.message) };
          return { ok: false, error: formatRequestError(failure.message) };
        }
        if (!body || body.ok !== true) {
          const failure = readHttpError(response, body, t('requestFailed'));
          return { ok: false, error: failureText(failure.message) };
        }
        const reply = typeof body.text === 'string' ? body.text : '';
        if (reply.trim().length === 0) {
          return { ok: false, error: failureText(t('emptyResult')) };
        }
        return { ok: true, reply };
      }

      async function generate() {
        if (!complete || tooLong || busyRef.current || ocrBusyRef.current) return;
        const request = { effort, occasion, target, text: normalized };
        const requestId = requestTokenRef.current + 1;
        requestTokenRef.current = requestId;
        cancelledRef.current = false;
        busyRef.current = true;
        abortControllerRef.current = null;
        setForceConfirm(false);
        copyTokenRef.current += 1;
        setBusy(true);
        setErrorTone('error');
        setError('');
        setOcrError('');
        setResult('');
        setCopyState('');

        let useCommand = false;
        try {
          useCommand = typeof activeSessionId === 'string'
            && activeSessionId.length > 0
            && typeof remote?.commands?.execute === 'function';
        } catch {
          // Reading an uninjected Cordis service throws synchronously. That
          // just disables the host command path for this request; the HTTP
          // fallback below still releases busy state through the normal flow.
          useCommand = false;
        }

        let outcome;
        try {
          outcome = await withTimeout(
            useCommand ? runViaCommand(activeSessionId, request) : runViaHttp(request),
            REQUEST_TIMEOUT_MS,
          );
        } catch (failure) {
          const timedOut = failure?.code === 'YPM_REQUEST_TIMEOUT';
          if (!mountedRef.current || requestTokenRef.current !== requestId) return;
          if (timedOut) abortControllerRef.current?.abort?.();
          busyRef.current = false;
          abortControllerRef.current = null;
          setBusy(false);
          if (cancelledRef.current) {
            settleCancelled();
            return;
          }
          if (timedOut) {
            setError(formatRequestError(t('requestTimeout')));
            return;
          }
          setError(formatRequestError(reasonText(failure)));
          return;
        }

        // Force unlock advances the token, so a late reply cannot touch the
        // newer request's busy state or overwrite its view. Cancel without
        // force unlock keeps the token and releases the form when it settles.
        if (!mountedRef.current || requestTokenRef.current !== requestId) return;
        busyRef.current = false;
        abortControllerRef.current = null;
        setBusy(false);
        if (cancelledRef.current) {
          settleCancelled();
          return;
        }
        if (!outcome.ok) {
          setError(outcome.error);
          return;
        }
        setLastChoice({ effort: request.effort, occasion: request.occasion, target: request.target });
        // Reset the three dropdowns back to their first options after each
        // successful generation while leaving the user's draft text in place.
        setEffort(DEFAULT_EFFORT);
        setOccasion(DEFAULT_OCCASION);
        setTarget(DEFAULT_TARGET);
        setResult(outcome.reply);
      }

      async function copy() {
        if (!result) return;
        const token = copyTokenRef.current + 1;
        copyTokenRef.current = token;
        try {
          await writeClipboard(result);
          if (copyTokenRef.current !== token) return;
          setCopyState('copied');
        } catch {
          if (copyTokenRef.current !== token) return;
          setCopyState('failed');
        }
      }

      function labelFor(labelKeys, value) {
        if (!Object.hasOwn(labelKeys, value)) return '';
        return t(labelKeys[value]);
      }

      function choiceLabel() {
        if (!lastChoice) return '';
        return [
          labelFor(EFFORT_LABEL_KEYS, lastChoice.effort),
          labelFor(OCCASION_LABEL_KEYS, lastChoice.occasion),
          labelFor(TARGET_LABEL_KEYS, lastChoice.target),
        ].filter(Boolean).join(' · ');
      }
      const showEmptyPrompt = !result && !error && !busy && !ocrBusy;

      let statusButton = null;
      if (busy) {
        const notice = errorTone === 'notice';
        const statusClass = notice ? 'ypm-reply-force' : 'ypm-reply-cancel';
        let statusLabel = 'cancel';
        let statusAction = cancelWaiting;
        if (notice) {
          statusLabel = forceConfirm ? 'forceConfirm' : 'forceUnlock';
          statusAction = forceConfirm
            ? (event) => {
                // The second click of a double click must not confirm.
                if (event?.detail > 1) return;
                forceUnlock();
              }
            : () => setForceConfirm(true);
        }
        statusButton = h('button', {
          className: statusClass,
          type: 'button',
          onClick: statusAction,
          onKeyDown: (event) => {
            // Holding Enter fires repeated clicks on the same button, including
            // across the relabel to the confirmation step. Stop at the first
            // repeat; a fresh key press is required for the confirmation.
            if (event?.repeat) event.preventDefault?.();
          },
        }, t(statusLabel));
      }

      function selectField(field, label, value, options, setter) {
        const id = `${uid}-${field}`;
        return h('label', { className: 'ypm-reply-field', htmlFor: id },
          h('span', { className: 'ypm-reply-label' }, label),
          h('select', {
            id,
            className: 'ypm-reply-select',
            value,
            disabled: formLocked,
            'aria-required': 'true',
            onChange: (event) => {
              setter(event.target.value);
              markEdited();
            },
          },
            ...options.map(([optionValue, optionLabel]) => h('option', { key: optionValue, value: optionValue }, optionLabel)),
          ),
        );
      }

      function renderOcrBar() {
        if (!preview && !ocrBusy && !ocrStatus && !ocrError) return null;
        const recognizingStatus = ocrBusy
          ? h('p', { className: 'ypm-reply-ocr-status', role: 'status' }, t('ocrRecognizing'))
          : null;
        const cancelButton = ocrBusy
          ? h('button', {
              className: 'ypm-reply-ocr-cancel',
              type: 'button',
              onClick: cancelOcr,
            }, t('ocrCancel'))
          : null;
        let statusNode = null;
        if (ocrBusy) {
          statusNode = recognizingStatus;
        } else if (ocrStatus) {
          statusNode = h('p', { className: 'ypm-reply-ocr-status', role: 'status' }, ocrStatus);
        }
        let content = null;
        if (preview) {
          const previewAction = ocrBusy
            ? cancelButton
            : h('button', {
                className: 'ypm-reply-preview-clear',
                type: 'button',
                disabled: busy,
                onClick: clearPreview,
              }, t('ocrClearPreview'));
          content = h('div', { className: 'ypm-reply-ocr-preview' },
            h('img', {
              className: 'ypm-reply-preview-img',
              src: preview.url,
              alt: preview.name || t('ocrPreviewAlt'),
            }),
            h('div', { className: 'ypm-reply-preview-meta' },
              preview.name
                ? h('span', { className: 'ypm-reply-preview-name' }, preview.name)
                : null,
              statusNode,
            ),
            previewAction,
          );
        } else if (ocrBusy) {
          content = h('div', { className: 'ypm-reply-ocr-preview' },
            recognizingStatus,
            cancelButton,
          );
        } else if (ocrStatus) {
          content = h('p', { className: 'ypm-reply-ocr-status', role: 'status' }, ocrStatus);
        }
        return h('div', { className: 'ypm-reply-ocr-bar' },
          content,
          ocrError
            ? h('p', { className: 'ypm-reply-ocr-error', role: 'alert' }, ocrError)
            : null,
        );
      }

      let outputNode = null;
      if (result) {
        outputNode = h('div', { className: 'ypm-reply-result' },
          lastChoice
            ? h('p', { className: 'ypm-reply-copy-note' }, t('lastChoice', { choice: choiceLabel() }))
            : null,
          copyState === 'failed'
            ? h('p', { className: 'ypm-reply-copy-note failed' }, t('copyFailed'))
            : null,
          h('pre', { className: 'ypm-reply-result-text' }, result),
        );
      } else if (showEmptyPrompt) {
        outputNode = h('p', { className: 'ypm-reply-empty' }, t('resultEmpty'));
      }

      return h('main', {
        className: 'ypm-reply-page',
        'aria-labelledby': titleId,
        tabIndex: -1,
        ref: pageRef,
        'data-ypm-reply': 'page',
        onDragOver: handlePageDragOver,
        onDragLeave: handlePageDragLeave,
        onDrop: handlePageDrop,
        onPaste: handlePagePaste,
      },
        h('div', { className: 'ypm-reply-container' },
          h('header', { className: 'ypm-reply-header' },
            h('div', { className: 'ypm-reply-title-group' },
              h('span', { className: 'ypm-reply-title-icon', 'aria-hidden': 'true' },
                h(FeatherIcon, { size: 20 }),
              ),
              h('div', { className: 'ypm-reply-heading' },
                h('h1', { className: 'ypm-reply-title', id: titleId }, t('title')),
                h('p', { className: 'ypm-reply-subtitle' }, t('subtitle')),
              ),
            ),
            h('button', {
              className: 'ypm-reply-back',
              type: 'button',
              onClick: () => onBack?.(),
            }, t('backToChat')),
          ),
          h('div', { className: 'ypm-reply-workspace' },
            h('section', { className: 'ypm-reply-card ypm-reply-form-pane' },
              h('div', { className: 'ypm-reply-selects' },
                selectField('effort', t('effort'), effort,
                  EFFORT_OPTIONS.map((value) => [value, t(EFFORT_LABEL_KEYS[value])]),
                  setEffort),
                selectField('occasion', t('occasion'), occasion,
                  OCCASION_OPTIONS.map((value) => [value, t(OCCASION_LABEL_KEYS[value])]),
                  setOccasion),
                selectField('target', t('target'), target,
                  TARGET_OPTIONS.map((value) => [value, t(TARGET_LABEL_KEYS[value])]),
                  setTarget),
              ),
              h('div', { className: 'ypm-reply-field' },
                h('div', { className: 'ypm-reply-field-head' },
                  h('label', { className: 'ypm-reply-label', htmlFor: `${uid}-text` }, t('text')),
                  h('div', { className: 'ypm-reply-field-tools' },
                    h('button', {
                      className: 'ypm-reply-tool-btn ypm-reply-upload-btn',
                      type: 'button',
                      disabled: formLocked,
                      onClick: () => fileInputRef.current?.click?.(),
                    }, t('uploadImage')),
                    h('button', {
                      className: 'ypm-reply-tool-btn ypm-reply-clear-btn',
                      type: 'button',
                      disabled: formLocked || draft.length === 0,
                      onClick: clearDraft,
                    }, t('clearText')),
                    h('input', {
                      ref: fileInputRef,
                      className: 'ypm-reply-file-input',
                      type: 'file',
                      accept: OCR_ACCEPT,
                      tabIndex: -1,
                      'aria-hidden': 'true',
                      disabled: formLocked,
                      onChange: handleFileChange,
                    }),
                  ),
                ),
                h('div', {
                  ref: dropzoneRef,
                  className: `ypm-reply-dropzone${dragging ? ' dragging' : ''}`,
                  onDragOver: handleDragOver,
                  onDragLeave: handleDragLeave,
                  onDrop: handleDrop,
                },
                  h('textarea', {
                    id: `${uid}-text`,
                    ref: textareaRef,
                    className: 'ypm-reply-textarea',
                    value: draft,
                    disabled: formLocked,
                    placeholder: t('textPlaceholder'),
                    'aria-required': 'true',
                    'aria-describedby': `${uid}-hint`,
                    spellCheck: false,
                    onPaste: handlePaste,
                    onChange: (event) => {
                      setDraft(event.target.value);
                      markEdited();
                    },
                  }),
                  dragging
                    ? h('p', { className: 'ypm-reply-drop-banner', role: 'status' }, t('ocrDropHint'))
                    : null,
                ),
                renderOcrBar(),
                h('div', { className: 'ypm-reply-meta' },
                  h('span', { id: `${uid}-hint` }, t('textHint')),
                  h('span', { className: `ypm-reply-count${tooLong ? ' over' : ''}`, 'aria-live': 'polite' }, t('charCount', { count, limit: MAX_INPUT_CHARS })),
                ),
              ),
              h('div', { className: 'ypm-reply-actions' },
                h('button', {
                  className: 'ypm-reply-submit',
                  type: 'button',
                  disabled: !canSubmit,
                  onClick: generate,
                }, busy ? t('generating') : t('generate')),
                statusButton,
              ),
              !complete && !busy && !ocrBusy && !result && !tooLong
                ? h('p', { className: 'ypm-reply-incomplete', role: 'status' }, t('incomplete'))
                : null,
              tooLong
                ? h('p', { className: 'ypm-reply-incomplete', role: 'status' }, t('tooLong', { limit: MAX_INPUT_CHARS }))
                : null,
              h('p', { className: 'ypm-reply-hint' }, t('hint')),
            ),
            h('section', { className: 'ypm-reply-card ypm-reply-output-pane', 'aria-live': 'polite' },
              h('div', { className: 'ypm-reply-result-head' },
                h('span', { className: 'ypm-reply-result-title' }, t('result')),
                result
                  ? h('button', { className: 'ypm-reply-copy', type: 'button', onClick: copy },
                      copyState === 'copied' ? t('copied') : t('copy'))
                  : null,
              ),
              error
                ? h('div', {
                    className: errorTone === 'notice' ? 'ypm-reply-notice' : 'ypm-reply-error',
                    role: errorTone === 'notice' ? 'status' : 'alert',
                  }, error)
                : null,
              outputNode,
            ),
          ),
        ),
      );
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICT), 'ypm-reply: dictionaries');
      const fallbackT = (key, params = {}) => {
        const template = DICT.zh[key];
        if (typeof template !== 'string') return key;
        return template.replace(/\{(\w+)\}/gu, (match, name) => (
          params && Object.hasOwn(params, name) ? String(params[name]) : match
        ));
      };
      const boundT = typeof ctx.locale?.bind === 'function'
        ? ctx.locale.bind(NS)
        : fallbackT;

      ctx.effect(() => registerStyle(), 'ypm-reply: styles');

      ctx.effect(() => ctx.slots.inject(SIDEBAR_SLOT_NAME, () => ctx.slots.register({
        name: SIDEBAR_SLOT_NAME,
        id: PANEL_ID,
        order: 20,
        label: () => boundT('launcher'),
        locale: NS,
      }, FeatherIcon)), 'ypm-reply: sidebar entry');

      ctx.effect(() => ctx.slots.inject(MAIN_SLOT_NAME, () => ctx.slots.register({
        name: MAIN_SLOT_NAME,
        key: PANEL_ID,
        locale: NS,
      }, (props) => {
        const hostHook = typeof props.useSessions === 'function' ? props.useSessions : null;
        return h(ReplyPage, {
          ...props,
          key: hostHook ? 'host-sessions' : 'fallback-sessions',
          useSessions: hostHook ?? useNoSessions,
          remote: ctx.remote,
          onBack: () => ctx.layout?.selectPanel?.(null),
        });
      })), 'ypm-reply: reply page');
    }

    return {
      inject: ['slots', 'locale', 'layout', 'remote', 'remote:commands'],
      apply,
    };
  },
});
