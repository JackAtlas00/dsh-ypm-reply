window.__ModuleLoader__.load({
  id: 'dsh-ypm-reply',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const h = React.createElement;
    const { useCallback, useEffect, useId, useRef, useState } = React;

    const NS = 'dsh-ypm-reply';
    // Keep these two protocol names in sync with index.js and the DSH slot
    // contract. They live here so the client has a single source of truth too.
    const COMMAND_NAME = 'ypm-reply';
    const SLOT_NAME = 'conversation.composer.dock';
    // Keep in sync with MAX_INPUT_CHARS in lib/contract.js; the browser bundle
    // cannot import the host module. test/client.test.js guards the value.
    const MAX_INPUT_CHARS = 20000;
    // Keep these three lists in sync with EFFORT_OPTIONS, OCCASION_OPTIONS,
    // and TARGET_OPTIONS in lib/contract.js. test/client.test.js compares the
    // rendered choices with the host contract.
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
        close: '关闭',
        effort: '推理档',
        effortPlaceholder: '请选择（low / high）',
        effortLow: 'low',
        effortHigh: 'high',
        occasion: '发送场合',
        occasionPlaceholder: '请选择（群聊 / 私聊）',
        occasionGroup: '群聊',
        occasionPrivate: '私聊',
        target: '目标',
        targetPlaceholder: '请选择（A–E）',
        targetA: 'A · 隐晦点题',
        targetB: 'B · 礼貌推掉',
        targetC: 'C · 拖一下',
        targetD: 'D · 改范围',
        targetE: 'E · 要资源',
        text: '对方原话',
        textPlaceholder: '粘贴那段不得体的派活或聊天原话…',
        textHint: '只输入原话；点「生成回函」会把这段原话发送给当前会话模型。不要填写真实姓名、工号、公司名或未打码的截图内容。',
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
        errorTitle: '这次没生成成功',
        incomplete: '请先亲自选好推理档、发送场合和目标，并填写对方原话。',
        tooLong: '原话太长了（最多 {limit} 字），请截取要回复的那一段。',
        copyFailed: '复制失败，请选中结果文字后手动复制。',
        hint: '三项选择只用于这一次请求；不会改动 DSH 全局或本会话的模型档位，也不会自动发送。',
        charCount: '{count} / {limit}',
        remoteError: '请求失败：{message}',
        requestFailed: '请求失败，请重试。',
        errorUnknown: 'DSH 没有返回可用的命令结果，请重试。',
        emptyResult: '模型没有返回可用回函，请重试。',
        lastChoice: '本次选择：{choice}',
      },
      en: {
        launcher: "Hacker's Reply",
        title: "Hacker's Reply",
        subtitle: 'Turn a clumsy request into words you can send with dignity.',
        close: 'Close',
        effort: 'Reasoning effort',
        effortPlaceholder: 'Choose one (low / high)',
        effortLow: 'low',
        effortHigh: 'high',
        occasion: 'Venue',
        occasionPlaceholder: 'Choose one (group / private)',
        occasionGroup: 'Group chat',
        occasionPrivate: 'Private chat',
        target: 'Goal',
        targetPlaceholder: 'Choose one (A–E)',
        targetA: 'A · Point it out gently',
        targetB: 'B · Politely decline',
        targetC: 'C · Stall with a follow-up',
        targetD: 'D · Narrow the scope',
        targetE: 'E · Ask for resources',
        text: 'Their original wording',
        textPlaceholder: 'Paste the clumsy request or chat message here…',
        textHint: 'Enter only their wording. Clicking “Generate reply” sends it to the current session model. Do not include real names, employee IDs, company names, or unmasked screenshots.',
        generate: 'Generate reply',
        generating: 'Generating…',
        cancel: 'Cancel waiting',
        cancelled: 'Stopped waiting. Any late result is ignored. The form unlocks after the old request settles, or you can choose “Force unlock” to start again now.',
        cancelledSettled: 'Stopped waiting. The late result was ignored. You can choose the options and generate again.',
        forceUnlock: 'Force unlock',
        forceConfirm: 'Confirm force unlock',
        forceUnlocked: 'Unlocked. If the old request returns later, its result will be ignored.',
        copy: 'Copy reply',
        copied: 'Copied',
        result: 'Copy-ready reply',
        errorTitle: 'This reply was not generated',
        incomplete: 'Choose the reasoning effort, venue, and goal yourself, and enter their wording first.',
        tooLong: 'The pasted wording is too long ({limit} characters max). Trim it to the part you need answered.',
        copyFailed: 'Copy failed. Select the result text and copy it manually.',
        hint: "These choices apply to this request only; they do not change DSH defaults or this session's model setting, and nothing is sent automatically.",
        charCount: '{count} / {limit}',
        remoteError: 'Request failed: {message}',
        requestFailed: 'The request failed. Please try again.',
        errorUnknown: 'DSH returned no usable command result. Please try again.',
        emptyResult: 'The model returned no usable reply. Please try again.',
        lastChoice: 'Used for this reply: {choice}',
      },
    };

    const CSS = `
.ypm-reply-launcher {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #5f6368);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
}
.ypm-reply-launcher:hover {
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, #171717);
}
.ypm-reply-launcher:focus-visible,
.ypm-reply-panel button:focus-visible,
.ypm-reply-panel select:focus-visible,
.ypm-reply-panel textarea:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #2563eb);
  outline-offset: 2px;
}
.ypm-reply-panel {
  position: fixed;
  right: 16px;
  bottom: 88px;
  z-index: 100000;
  box-sizing: border-box;
  width: min(460px, calc(100vw - 32px));
  max-height: calc(100vh - 112px);
  overflow-y: auto;
  padding: 18px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  border-radius: 16px;
  background: var(--dsw-alias-bg-elevated, #ffffff);
  color: var(--dsw-alias-label-primary, #171717);
  box-shadow: var(--dsw-shadow-lv1, 0 12px 36px rgba(0, 0, 0, 0.18));
  font-family: var(--dsw-font-family, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif);
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  outline: none;
}
.ypm-reply-panel * { box-sizing: border-box; }
.ypm-reply-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.ypm-reply-heading { min-width: 0; }
.ypm-reply-title {
  margin: 0;
  color: var(--dsw-alias-label-primary, #171717);
  font-size: 17px;
  font-weight: 650;
  line-height: 1.3;
  letter-spacing: 0.01em;
}
.ypm-reply-subtitle {
  margin: 4px 0 0;
  color: var(--dsw-alias-label-secondary, #666b73);
  font-size: 12px;
  line-height: 1.5;
}
.ypm-reply-close {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  margin: -2px -4px 0 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #666b73);
  font: inherit;
  font-size: 22px;
  line-height: 24px;
  cursor: pointer;
}
.ypm-reply-close:hover { background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06)); color: var(--dsw-alias-label-primary, #171717); }
.ypm-reply-field { display: block; margin: 0 0 11px; }
.ypm-reply-label {
  display: block;
  margin: 0 0 4px;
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
.ypm-reply-select { height: 34px; padding: 0 9px; }
.ypm-reply-select:disabled,
.ypm-reply-textarea:disabled { opacity: 0.62; cursor: not-allowed; }
.ypm-reply-textarea {
  min-height: 92px;
  max-height: 230px;
  padding: 8px 10px;
  line-height: 1.55;
  resize: vertical;
}
.ypm-reply-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 4px;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 11px;
  line-height: 1.45;
}
.ypm-reply-count { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.ypm-reply-count.over { color: var(--dsw-alias-label-error, #b42318); font-weight: 600; }
.ypm-reply-submit {
  display: block;
  width: 100%;
  min-height: 36px;
  margin-top: 10px;
  padding: 8px 14px;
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
  margin-top: 6px;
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
.ypm-reply-force:hover { background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06)); color: var(--dsw-alias-label-primary, #171717); }
.ypm-reply-incomplete {
  margin: 7px 0 0;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 11px;
  line-height: 1.45;
}
.ypm-reply-error {
  margin: 12px 0 0;
  padding: 9px 11px;
  border: 1px solid rgba(180, 35, 24, 0.28);
  border-radius: 9px;
  background: rgba(180, 35, 24, 0.08);
  color: var(--dsw-alias-label-error, #b42318);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ypm-reply-notice {
  margin: 12px 0 0;
  padding: 9px 11px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  border-radius: 9px;
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.04));
  color: var(--dsw-alias-label-secondary, #666b73);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ypm-reply-result {
  margin: 14px 0 0;
  padding-top: 13px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
}
.ypm-reply-result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
}
.ypm-reply-result-title { font-size: 12px; font-weight: 600; }
.ypm-reply-copy {
  flex: 0 0 auto;
  padding: 3px 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-primary, #171717);
  font: inherit;
  font-size: 11px;
  line-height: 1.5;
  cursor: pointer;
}
.ypm-reply-copy:hover { background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.06)); }
.ypm-reply-copy-note { margin: 0 0 6px; color: var(--dsw-alias-label-tertiary, #7c828c); font-size: 11px; }
.ypm-reply-copy-note.failed { color: var(--dsw-alias-label-error, #b42318); }
.ypm-reply-result-text {
  margin: 0;
  padding: 10px 11px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  border-radius: 9px;
  background: var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.035));
  color: var(--dsw-alias-label-primary, #171717);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}
.ypm-reply-hint {
  margin: 12px 0 0;
  color: var(--dsw-alias-label-tertiary, #7c828c);
  font-size: 11px;
  line-height: 1.5;
}
@media (max-width: 520px) {
  .ypm-reply-panel { right: 8px; bottom: 72px; width: calc(100vw - 16px); max-height: calc(100vh - 90px); padding: 15px; }
}
`;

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

    function Dock({ sessionId, t, remote }) {
      // Keying the stateful view by the slot's session id ensures choices and
      // replies never leak into a different conversation, even if the host
      // reuses one mounted component for a session switch.
      return h(StatefulDock, { key: sessionId, sessionId, t, remote });
    }

    function StatefulDock({ sessionId, t, remote }) {
      const [open, setOpen] = useState(false);
      const [effort, setEffort] = useState('');
      const [occasion, setOccasion] = useState('');
      const [target, setTarget] = useState('');
      const [draft, setDraft] = useState('');
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [errorTone, setErrorTone] = useState('error');
      const [forceConfirm, setForceConfirm] = useState(false);
      const [result, setResult] = useState('');
      const [lastChoice, setLastChoice] = useState(null);
      const [copyState, setCopyState] = useState('');
      const launcherRef = useRef(null);
      const panelRef = useRef(null);
      const requestTokenRef = useRef(0);
      const copyTokenRef = useRef(0);
      const busyRef = useRef(false);
      const cancelledRef = useRef(false);
      const wasBusyRef = useRef(false);
      const mountedRef = useRef(true);
      const uid = useId();
      const titleId = `${uid}-title`;
      const normalized = normalizeDraft(draft);
      const count = textLength(normalized);
      const tooLong = count > MAX_INPUT_CHARS;
      const complete = effort !== '' && occasion !== '' && target !== '' && normalized.length > 0;
      const canSubmit = complete && !tooLong && !busy;

      const close = useCallback(() => {
        setForceConfirm(false);
        setOpen(false);
        launcherRef.current?.focus?.();
      }, []);

      useEffect(() => {
        if (!open) return undefined;
        panelRef.current?.focus();
        const onKeyDown = (event) => {
          if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
          if (event.key !== 'Escape') return;
          const panel = panelRef.current;
          if (!panel) return;
          const inPanel = typeof panel.contains === 'function'
            && event.target !== null
            && event.target !== undefined
            && panel.contains(event.target);
          const onBody = event.target === document.body || event.target === document.documentElement;
          if (inPanel || onBody) close();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
      }, [open, close]);

      useEffect(() => {
        const wasBusy = wasBusyRef.current;
        wasBusyRef.current = busy;
        if (!wasBusy || busy || !open) return;
        const panel = panelRef.current;
        if (!panel) return;
        const active = document.activeElement;
        const onBody = active === null || active === undefined
          || active === document.body || active === document.documentElement;
        const inside = typeof panel.contains === 'function'
          && active !== null && active !== undefined && panel.contains(active);
        if (onBody || inside) panel.focus?.();
      }, [busy, open]);

      useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
          requestTokenRef.current += 1;
          copyTokenRef.current += 1;
        };
      }, []);

      function markEdited() {
        copyTokenRef.current += 1;
        setError('');
        setResult('');
        setLastChoice(null);
        setCopyState('');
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
      }

      function forceUnlock() {
        if (!busyRef.current) return;
        requestTokenRef.current += 1;
        cancelledRef.current = false;
        busyRef.current = false;
        setForceConfirm(false);
        setBusy(false);
        setErrorTone('notice');
        setError(t('forceUnlocked'));
      }

      async function generate() {
        if (!complete || tooLong || busyRef.current) return;
        const request = { effort, occasion, target, text: normalized };
        const line = `/${COMMAND_NAME} ${JSON.stringify(request)}`;
        const requestId = requestTokenRef.current + 1;
        requestTokenRef.current = requestId;
        cancelledRef.current = false;
        busyRef.current = true;
        setForceConfirm(false);
        copyTokenRef.current += 1;
        setBusy(true);
        setErrorTone('error');
        setError('');
        setResult('');
        setCopyState('');
        let response;
        try {
          response = await remote.commands.execute(sessionId, line, []);
        } catch (failure) {
          if (!mountedRef.current || requestTokenRef.current !== requestId) return;
          busyRef.current = false;
          setBusy(false);
          if (cancelledRef.current) {
            settleCancelled();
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
        setBusy(false);
        if (cancelledRef.current) {
          settleCancelled();
          return;
        }
        if (!response) {
          setError(failureText(t('errorUnknown')));
          return;
        }
        if (response.ok !== true) {
          setError(formatRequestError(reasonText(response?.error)));
          return;
        }
        const commandResult = response.value?.result;
        if (!commandResult) {
          setError(failureText(t('errorUnknown')));
          return;
        }
        if (commandResult.kind !== 'success') {
          const message = safeText(commandResult.text) || t('errorUnknown');
          setError(failureText(message));
          return;
        }
        const reply = typeof commandResult.text === 'string' ? commandResult.text : '';
        if (reply.trim().length === 0) {
          setError(failureText(t('emptyResult')));
          return;
        }
        setLastChoice({ effort: request.effort, occasion: request.occasion, target: request.target });
        // Each request needs three fresh, active choices. Clearing them here
        // prevents the next click from silently reusing this request's choice.
        setEffort('');
        setOccasion('');
        setTarget('');
        setResult(reply);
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

      function selectField(field, label, value, placeholder, options, setter) {
        const id = `${uid}-${field}`;
        return h('label', { className: 'ypm-reply-field', htmlFor: id },
          h('span', { className: 'ypm-reply-label' }, label),
          h('select', {
            id,
            className: 'ypm-reply-select',
            value,
            disabled: busy,
            'aria-required': 'true',
            onChange: (event) => {
              setter(event.target.value);
              markEdited();
            },
          },
            h('option', { value: '', disabled: true }, placeholder),
            ...options.map(([optionValue, optionLabel]) => h('option', { key: optionValue, value: optionValue }, optionLabel)),
          ),
        );
      }

      const panel = open
        ? h('div', {
            className: 'ypm-reply-panel',
            role: 'dialog',
            'aria-labelledby': titleId,
            tabIndex: -1,
            ref: panelRef,
            'data-ypm-reply': 'panel',
          },
            h('div', { className: 'ypm-reply-header' },
              h('div', { className: 'ypm-reply-heading' },
                h('h2', { className: 'ypm-reply-title', id: titleId }, t('title')),
                h('p', { className: 'ypm-reply-subtitle' }, t('subtitle')),
              ),
              h('button', {
                className: 'ypm-reply-close',
                type: 'button',
                onClick: close,
                'aria-label': t('close'),
                title: t('close'),
              }, '×'),
            ),
            selectField('effort', t('effort'), effort, t('effortPlaceholder'),
              Object.entries(EFFORT_LABEL_KEYS).map(([value, key]) => [value, t(key)]),
              setEffort),
            selectField('occasion', t('occasion'), occasion, t('occasionPlaceholder'),
              Object.entries(OCCASION_LABEL_KEYS).map(([value, key]) => [value, t(key)]),
              setOccasion),
            selectField('target', t('target'), target, t('targetPlaceholder'),
              Object.entries(TARGET_LABEL_KEYS).map(([value, key]) => [value, t(key)]),
              setTarget),
            h('div', { className: 'ypm-reply-field' },
              h('label', { className: 'ypm-reply-label', htmlFor: `${uid}-text` }, t('text')),
              h('textarea', {
                id: `${uid}-text`,
                className: 'ypm-reply-textarea',
                value: draft,
                disabled: busy,
                placeholder: t('textPlaceholder'),
                'aria-required': 'true',
                'aria-describedby': `${uid}-hint`,
                spellCheck: false,
                onChange: (event) => {
                  setDraft(event.target.value);
                  markEdited();
                },
              }),
              h('div', { className: 'ypm-reply-meta' },
                h('span', { id: `${uid}-hint` }, t('textHint')),
                h('span', { className: `ypm-reply-count${tooLong ? ' over' : ''}`, 'aria-live': 'polite' }, t('charCount', { count, limit: MAX_INPUT_CHARS })),
              ),
            ),
            h('button', {
              className: 'ypm-reply-submit',
              type: 'button',
              disabled: !canSubmit,
              onClick: generate,
            }, busy ? t('generating') : t('generate')),
            statusButton,
            !complete && !busy && !result && !tooLong
              ? h('p', { className: 'ypm-reply-incomplete', role: 'status' }, t('incomplete'))
              : null,
            tooLong
              ? h('p', { className: 'ypm-reply-incomplete', role: 'status' }, t('tooLong', { limit: MAX_INPUT_CHARS }))
              : null,
            error
              ? h('div', {
                  className: errorTone === 'notice' ? 'ypm-reply-notice' : 'ypm-reply-error',
                  role: errorTone === 'notice' ? 'status' : 'alert',
                }, error)
              : null,
            result
              ? h('div', { className: 'ypm-reply-result' },
                  h('div', { className: 'ypm-reply-result-head' },
                    h('span', { className: 'ypm-reply-result-title' }, t('result')),
                    h('button', { className: 'ypm-reply-copy', type: 'button', onClick: copy },
                      copyState === 'copied' ? t('copied') : t('copy')),
                  ),
                  lastChoice
                    ? h('p', { className: 'ypm-reply-copy-note' }, t('lastChoice', { choice: choiceLabel() }))
                    : null,
                  copyState === 'failed'
                    ? h('p', { className: 'ypm-reply-copy-note failed' }, t('copyFailed'))
                    : null,
                  h('pre', { className: 'ypm-reply-result-text' }, result),
                )
              : null,
            h('p', { className: 'ypm-reply-hint' }, t('hint')),
          )
        : null;

      return h(React.Fragment, null,
        h('button', {
          ref: launcherRef,
          type: 'button',
          className: 'ypm-reply-launcher',
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          title: t('launcher'),
          onClick: () => {
            if (open) {
              close();
              return;
            }
            setForceConfirm(false);
            setOpen(true);
          },
        },
          open
            ? h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false },
                h('path', { d: 'M6 6l12 12M18 6 6 18', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' }),
              )
            : h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false },
                h('path', { d: 'M4 6.5h16v11H4zM4.5 7l7.5 5.7L19.5 7', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
              ),
          h('span', null, t('launcher')),
        ),
        open ? createPortal(panel, document.body) : null,
      );
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICT), 'ypm-reply: dictionaries');
      ctx.effect(() => {
        const style = document.createElement('style');
        style.setAttribute('data-ypm-reply', 'style');
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, 'ypm-reply: styles');
      ctx.slots.inject(SLOT_NAME, () => ctx.slots.register({
        name: SLOT_NAME,
        id: 'ypm-reply',
        order: 30,
        locale: NS,
      }, (props) => h(Dock, { ...props, remote: ctx.remote })));
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply,
    };
  },
});
