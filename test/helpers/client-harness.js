/**
 * A deliberately small React-hooks test harness for client.js.
 *
 * It is not a general React renderer. It implements only the hooks and element
 * shapes used by this plugin, which lets the real client module run in Node's
 * VM without installing dependencies or spawning a browser. Effects run after
 * rendering, state updates are applied on the next harness.render(), and
 * refs are attached to the harness host objects like React refs: each render
 * clears the previous hosts' refs before reattaching the live ones.
 */

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SOURCE = readFileSync(new URL('../../client.js', import.meta.url), 'utf8');
export const SUCCESS_REPLY = '【可发】\n王哥，我这边核对后给您回音。\n\n【短版】\n我核对后回您。';

const textEncoder = new TextEncoder();

function partBytes(part) {
  if (part instanceof TestBlob) return new Uint8Array(part._bytes);
  if (typeof part === 'string') return textEncoder.encode(part);
  if (part instanceof ArrayBuffer) return new Uint8Array(part);
  if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
  return textEncoder.encode(String(part));
}

/**
 * Minimal Blob substitute with real byte storage, type, size, slice,
 * arrayBuffer(), and text(). The client checks `file instanceof Blob`, so the
 * same constructor must be installed in the VM sandbox and used by tests.
 */
export class TestBlob {
  constructor(parts = [], options = {}) {
    const chunks = Array.from(parts, partBytes);
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    this._bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      this._bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const rawType = typeof options?.type === 'string' ? options.type : '';
    this.type = /^[\x20-\x7e]*$/u.test(rawType) ? rawType.toLowerCase() : '';
  }

  get size() {
    return this._bytes.byteLength;
  }

  slice(start = 0, end = this.size, contentType = '') {
    const size = this.size;
    const clamp = (value, fallback) => {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return fallback;
      const truncated = Math.trunc(numeric);
      if (truncated < 0) return Math.max(size + truncated, 0);
      return Math.min(truncated, size);
    };
    const from = clamp(start, 0);
    const to = Math.max(from, clamp(end, size));
    return new TestBlob([this._bytes.subarray(from, to)], { type: contentType });
  }

  async arrayBuffer() {
    return this._bytes.buffer.slice(
      this._bytes.byteOffset,
      this._bytes.byteOffset + this._bytes.byteLength,
    );
  }

  async text() {
    return Buffer.from(this._bytes).toString('utf8');
  }
}

export class TestFile extends TestBlob {
  constructor(parts = [], name = '', options = {}) {
    super(parts, options);
    this.name = String(name);
  }
}

function createFileReaderClass(control) {
  return class TestFileReader {
    static EMPTY = 0;
    static LOADING = 1;
    static DONE = 2;

    constructor() {
      this.result = null;
      this.error = null;
      this.readyState = 0;
      this.onload = null;
      this.onerror = null;
      this.onabort = null;
      this.onloadend = null;
      this._aborted = false;
    }

    readAsDataURL(file) {
      if (this.readyState === 1) throw new Error('FileReader is already reading');
      this.readyState = 1;
      this.result = null;
      this.error = null;
      this._aborted = false;
      control.reads.push({
        method: 'readAsDataURL',
        name: file?.name ?? '',
        type: file?.type ?? '',
        size: file?.size ?? 0,
      });
      queueMicrotask(() => {
        const finish = (kind) => {
          this.readyState = 2;
          if (kind === 'load') {
            this.onload?.({ target: this });
          } else if (kind === 'abort') {
            this.result = null;
            this.onabort?.({ target: this });
          } else {
            this.result = null;
            this.error = Object.assign(new Error('read failed'), { name: 'NotReadableError' });
            this.onerror?.({ target: this });
          }
          this.onloadend?.({ target: this });
        };
        if (this._aborted || control.outcome === 'abort') {
          finish('abort');
          return;
        }
        if (control.outcome === 'error' || !(file instanceof TestBlob)) {
          finish('error');
          return;
        }
        const raw = `data:${file.type || 'application/octet-stream'};base64,${Buffer.from(file._bytes).toString('base64')}`;
        this.result = typeof control.transformResult === 'function'
          ? control.transformResult(raw, file)
          : raw;
        finish('load');
      });
    }

    abort() {
      if (this.readyState !== 1) return;
      this._aborted = true;
    }
  };
}

export function sessionState(sessionId = 'session-a') {
  if (!sessionId) return { byId: {} };
  return {
    byId: {
      [sessionId]: {
        id: sessionId,
        retainedBy: { mainView: 1 },
      },
    },
  };
}

export function createClientHarness(options = {}) {
  let loaded;
  let React;
  let moduleExports;
  let activeInstance;
  let nextId = 0;
  let nextInstanceId = 0;
  let hostOccurrences = new Map();
  let allHosts = [];
  let pendingEffects = [];
  let lastRenderArgs = {};
  let retiredStateWrites = 0;
  const instances = new Map();
  const headChildren = [];
  const bodyChildren = [];
  const listeners = new Map();
  const listenerEntries = new Map();
  const copied = [];
  const execCalls = [];
  const selectPanelCalls = [];
  const fetchCalls = [];
  const sessionHookCalls = [];
  const createdUrls = [];
  const revokedUrls = [];
  let nextBlobUrlId = 0;
  let copyByExec = true;

  const clipboardWrite = options.clipboardWrite ?? (async (text) => { copied.push(text); });
  const remoteExecute = options.execute ?? (async () => ({
    ok: true,
    value: { commandId: 'cmd-1', result: { kind: 'success', text: SUCCESS_REPLY } },
  }));
  const baseFetch = options.fetch ?? (async (url) => {
    if (String(url).endsWith('ypm-reply-api/ocr')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, text: '王哥：明早把报表发群里。', engine: 'vision' };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, text: SUCCESS_REPLY };
      },
    };
  });
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    return baseFetch(url, init);
  };
  const effectCleanups = [];
  const registered = [];
  const unregistered = [];
  const locale = { ns: undefined, dict: undefined };
  // Per-harness FileReader seam: tests may set outcome to 'error' or 'abort'
  // (simulating an OS read failure / abort), or transformResult to a function
  // that alters the produced data URL. reads records every readAsDataURL call.
  const fileReader = { reads: [], outcome: 'load', transformResult: null };

  function makeNode(tag) {
    const node = {
      tag,
      style: {},
      attrs: {},
      value: '',
      removed: false,
      parent: null,
      focusCalls: 0,
      selectCalls: 0,
      setAttribute(name, value) { this.attrs[name] = String(value); },
      focus() {
        this.focusCalls += 1;
        document.activeElement = this;
      },
      select() {
        this.selectCalls += 1;
      },
      remove() {
        this.removed = true;
        if (!Array.isArray(this.parent)) return;
        const index = this.parent.indexOf(this);
        if (index !== -1) this.parent.splice(index, 1);
        this.parent = null;
      },
    };
    return node;
  }

  const document = {
    activeElement: null,
    documentElement: { tag: 'html' },
    head: {
      appendChild(node) {
        node.parent = headChildren;
        headChildren.push(node);
        return node;
      },
      querySelector(selector) {
        if (selector === 'style[data-ypm-reply="style"]') {
          return headChildren.find((node) => node.tag === 'style' && node.attrs['data-ypm-reply'] === 'style') ?? null;
        }
        return null;
      },
    },
    body: {
      appendChild(node) {
        node.parent = bodyChildren;
        bodyChildren.push(node);
        return node;
      },
    },
    createElement: makeNode,
    addEventListener(type, handler, options) {
      const capture = options === true || options?.capture === true;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
      const entries = listenerEntries.get(type) ?? [];
      if (!entries.some((entry) => entry.handler === handler && entry.capture === capture)) {
        entries.push({ handler, capture });
      }
      listenerEntries.set(type, entries);
    },
    removeEventListener(type, handler, options) {
      const capture = options === true || options?.capture === true;
      const entries = listenerEntries.get(type) ?? [];
      const index = entries.findIndex((entry) => entry.handler === handler && entry.capture === capture);
      if (index !== -1) entries.splice(index, 1);
      if (entries.length === 0) listenerEntries.delete(type);
      if (!entries.some((entry) => entry.handler === handler)) listeners.get(type)?.delete(handler);
      if (listeners.get(type)?.size === 0) listeners.delete(type);
    },
    execCommand(command) {
      execCalls.push(command);
      return copyByExec;
    },
  };

  const navigator = options.clipboard === false
    ? {}
    : {
        clipboard: {
          async writeText(text) {
            await clipboardWrite(text);
          },
        },
      };

  function disposeInstance(instance) {
    instance.disposed = true;
    for (const slot of instance.slots ?? []) {
      if (typeof slot?.cleanup === 'function') {
        try { slot.cleanup(); } catch { /* report through the test's explicit assertions */ }
      }
    }
  }

  function componentInstance(node) {
    const key = Object.prototype.hasOwnProperty.call(node.props, 'key') ? node.props.key : undefined;
    let instance = instances.get(node.type);
    if (instance === undefined || instance.key !== key) {
      if (instance !== undefined) disposeInstance(instance);
      instance = { key, slots: [], disposed: false, uid: nextInstanceId++ };
      instances.set(node.type, instance);
    }
    return instance;
  }

  function hookSlot() {
    if (!activeInstance) throw new Error('hook used outside a component render');
    const index = activeInstance.cursor++;
    return index;
  }

  function useState(initial) {
    const index = hookSlot();
    const owner = activeInstance;
    if (activeInstance.slots[index] === undefined) {
      activeInstance.slots[index] = {
        value: typeof initial === 'function' ? initial() : initial,
      };
    }
    const slot = activeInstance.slots[index];
    if (slot.setter === undefined) {
      slot.setter = (action) => {
        if (owner.disposed) retiredStateWrites += 1;
        slot.value = typeof action === 'function' ? action(slot.value) : action;
      };
    }
    return [slot.value, slot.setter];
  }

  function useRef(initial) {
    const index = hookSlot();
    if (activeInstance.slots[index] === undefined) {
      activeInstance.slots[index] = { current: initial };
    }
    return activeInstance.slots[index];
  }

  function useCallback(fn, deps) {
    const index = hookSlot();
    const slot = activeInstance.slots[index];
    if (slot === undefined || depsChanged(deps, slot.deps)) {
      activeInstance.slots[index] = { fn, deps };
    }
    return activeInstance.slots[index].fn;
  }

  function useId() {
    const index = hookSlot();
    if (activeInstance.slots[index] === undefined) {
      activeInstance.slots[index] = { id: `:r${nextId++}:` };
    }
    return activeInstance.slots[index].id;
  }

  function depsChanged(a, b) {
    if (a === undefined || b === undefined) return true;
    if (a === null || b === null) return a !== b;
    if (a.length !== b.length) return true;
    return a.some((value, index) => !Object.is(value, b[index]));
  }

  function useEffect(fn, deps) {
    const index = hookSlot();
    if (activeInstance.slots[index] === undefined) {
      activeInstance.slots[index] = { deps: undefined, cleanup: undefined };
    }
    const slot = activeInstance.slots[index];
    if (depsChanged(deps, slot.deps)) {
      slot.deps = deps;
      pendingEffects.push({ slot, fn });
    }
  }

  React = {
    Fragment: Symbol.for('ypm-reply-test-fragment'),
    createElement(type, props, ...children) {
      const next = props === null || props === undefined ? {} : { ...props };
      if (children.length === 1) next.children = children[0];
      else if (children.length > 1) next.children = children;
      return { __kind: 'element', type, props: next };
    },
    useState,
    useRef,
    useCallback,
    useId,
    useEffect,
  };

  // Matches the small selector subset client.js uses in closest(): tag names
  // and [contenteditable] attribute checks, with comma-separated alternatives.
  function matchesHostSelector(host, selector) {
    const parts = String(selector).split(',').map((part) => part.trim()).filter(Boolean);
    return parts.some((part) => {
      const attribute = /^\[contenteditable(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/iu.exec(part);
      if (attribute) {
        const expected = attribute[1] ?? attribute[2] ?? attribute[3];
        const value = host.props?.contentEditable;
        if (value === undefined || value === null || value === false) return false;
        if (expected === undefined) return true;
        if (value === true) return expected === 'true' || expected === '';
        return String(value).toLowerCase() === expected.toLowerCase();
      }
      return host.tagName === part.toUpperCase();
    });
  }

  function expand(node, parent = null) {
    if (node === null || node === undefined || typeof node === 'boolean') return [];
    if (typeof node === 'string' || typeof node === 'number') return [];
    if (Array.isArray(node)) {
      const expanded = [];
      for (const child of node) expanded.push(...expand(child, parent));
      return expanded;
    }
    if (node.__kind !== 'element') throw new Error('unexpected node from client');
    if (typeof node.type === 'function') {
      const instance = componentInstance(node);
      const previous = activeInstance;
      activeInstance = instance;
      instance.cursor = 0;
      try {
        const { key: _key, ...props } = node.props;
        return expand(node.type(props), parent);
      } finally {
        activeInstance = previous;
      }
    }
    if (node.type === React.Fragment) {
      return expand(node.props.children, parent);
    }
    const contentEditable = node.props?.contentEditable;
    const host = {
      tag: node.type,
      tagName: typeof node.type === 'string' ? node.type.toUpperCase() : '',
      type: typeof node.props?.type === 'string' ? node.props.type : '',
      props: node.props,
      ownerUid: activeInstance?.uid ?? 0,
      parent,
      isContentEditable: contentEditable === true
        || contentEditable === ''
        || contentEditable === 'true'
        || contentEditable === 'plaintext-only',
      focusCalls: 0,
      clickCalls: 0,
      selectCalls: 0,
      children: [],
      focus() {
        this.focusCalls += 1;
        document.activeElement = this;
      },
      click() {
        this.clickCalls += 1;
      },
      select() {
        this.selectCalls += 1;
      },
      contains(candidate) {
        return candidate === this || this.children.includes(candidate);
      },
      closest(selector) {
        for (let current = this; current; current = current.parent ?? null) {
          if (matchesHostSelector(current, selector)) return current;
        }
        return null;
      },
    };
    const className = typeof node.props?.className === 'string' ? node.props.className : '';
    const role = typeof node.props?.role === 'string' ? node.props.role : '';
    const identity = `${host.ownerUid}|${host.tag}|${className}|${role}`;
    const occurrence = hostOccurrences.get(identity) ?? 0;
    hostOccurrences.set(identity, occurrence + 1);
    host.renderKey = `${identity}|${occurrence}`;
    allHosts.push(host);
    if (node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = host;
    host.children = expand(node.props.children, host);
    return [host, ...host.children];
  }

  const windowObject = {
    __ModuleLoader__: {
      load(definition) {
        loaded = definition;
      },
    },
  };

  const URLObject = {
    // Tests that need the no-preview OCR path pass createObjectURL: false;
    // the page then keeps its busy state without a preview image.
    ...(options.createObjectURL === false
      ? {}
      : {
          createObjectURL(blob) {
            const url = `blob:ypm-test/${++nextBlobUrlId}/${blob?.name ?? 'image'}`;
            createdUrls.push(url);
            return url;
          },
        }),
    revokeObjectURL(url) {
      revokedUrls.push(url);
    },
  };

  const sandbox = {
    window: windowObject,
    document,
    navigator,
    console,
    AbortController,
    Uint8Array,
    Blob: TestBlob,
    File: TestFile,
    // Tests that need the arrayBuffer fallback pass fileReader: false; the
    // sandbox then has no FileReader global, matching an environment without it.
    ...(options.fileReader === false ? {} : { FileReader: createFileReaderClass(fileReader) }),
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    URL: URLObject,
    setTimeout: options.setTimeout ?? setTimeout,
    clearTimeout: options.clearTimeout ?? clearTimeout,
    ...(options.location !== undefined ? { location: options.location } : {}),
    ...(options.fetch === false ? {} : { fetch: fetchImpl }),
  };

  runInNewContext(SOURCE, sandbox, { filename: 'client.js' });
  if (!loaded || loaded.id !== 'dsh-ypm-reply' || typeof loaded.factory !== 'function') {
    throw new Error('client.js did not register the expected module');
  }
  moduleExports = loaded.factory((name) => {
    if (name === 'react') return React;
    throw new Error(`unexpected client require: ${name}`);
  });

  function translate(language, key, params = {}) {
    const template = locale.dict?.[language]?.[key];
    if (template === undefined) return key;
    return template.replace(/\{(\w+)\}/g, (placeholder, name) => (
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder
    ));
  }

  const context = {
    effect(fn, label) {
      const cleanup = fn();
      effectCleanups.push({ label, cleanup });
      return cleanup;
    },
    locale: {
      register(ns, dict) {
        locale.ns = ns;
        locale.dict = dict;
        return () => { locale.dict = undefined; };
      },
      bind(ns) {
        return (key, params) => {
          if (ns !== locale.ns) return key;
          return translate(lastRenderArgs.language ?? 'zh', key, params);
        };
      },
    },
    layout: options.layout === false
      ? undefined
      : {
          selectPanel(panelId) {
            selectPanelCalls.push(panelId);
          },
        },
    slots: {
      inject(name, factory) {
        if (name !== 'sidebar.panellist' && name !== 'main') {
          throw new Error(`unexpected slot ${name}`);
        }
        return factory();
      },
      register(definition, component) {
        registered.push({ definition, component });
        return () => {
          unregistered.push(definition.name);
          const index = registered.findIndex((entry) => entry.definition === definition);
          if (index !== -1) registered.splice(index, 1);
        };
      },
    },
    remote: options.remote === false
      ? undefined
      : {
          commands: options.commands === false
            ? undefined
            : {
                execute(...args) {
                  return remoteExecute(...args);
                },
              },
    },
  };
  if (options.localeBind === false) context.locale.bind = undefined;
  moduleExports.apply(context);

  function getSlot(name) {
    return registered.find((entry) => entry.definition.name === name);
  }

  function renderSidebarIcon(props = {}) {
    const entry = getSlot('sidebar.panellist');
    if (!entry) throw new Error('missing sidebar.panellist registration');
    return entry.component(props);
  }

  function render(args) {
    if (args !== undefined) lastRenderArgs = { ...lastRenderArgs, ...args };
    const language = lastRenderArgs.language ?? 'zh';
    const hasExplicitSessions = Object.prototype.hasOwnProperty.call(lastRenderArgs, 'sessions');
    const sessionIdArg = Object.prototype.hasOwnProperty.call(lastRenderArgs, 'sessionId')
      ? lastRenderArgs.sessionId
      : 'session-a';
    const sessions = hasExplicitSessions
      ? lastRenderArgs.sessions
      : sessionState(sessionIdArg);
    const t = (key, params) => translate(language, key, params);
    const useSessions = lastRenderArgs.useSessions === false
      ? undefined
      : (selector) => {
          const index = hookSlot();
          if (activeInstance.slots[index] === undefined) activeInstance.slots[index] = {};
          sessionHookCalls.push(selector);
          return typeof selector === 'function' ? selector(sessions) : sessions;
        };

    const previousHosts = allHosts;
    const previousActive = document.activeElement;
    for (const host of allHosts) {
      const ref = host.props.ref;
      if (ref && typeof ref === 'object' && ref.current === host) ref.current = null;
    }
    allHosts = [];
    hostOccurrences = new Map();
    pendingEffects = [];
    const mainEntry = getSlot('main');
    if (!mainEntry) throw new Error('missing main registration');
    const element = mainEntry.component({
      useSessions,
      t,
    });
    expand(element);
    if (previousHosts.includes(previousActive) && previousActive.renderKey) {
      const replacement = allHosts.find(host => host.renderKey === previousActive.renderKey);
      if (replacement) {
        replacement.focusCalls = (replacement.focusCalls ?? 0) + (previousActive.focusCalls ?? 0);
        replacement.clickCalls = (replacement.clickCalls ?? 0) + (previousActive.clickCalls ?? 0);
        replacement.selectCalls = (replacement.selectCalls ?? 0) + (previousActive.selectCalls ?? 0);
        document.activeElement = replacement;
      } else {
        // The focused host left the tree without a successor (for example the
        // drop banner disappeared). A real browser moves focus to <body>.
        document.activeElement = document.body;
      }
    }
    const queued = pendingEffects;
    pendingEffects = [];
    for (const { slot, fn } of queued) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = fn();
      slot.effect = fn;
    }
    return allHosts;
  }

  function unmount() {
    const activeWasHost = allHosts.includes(document.activeElement);
    for (const host of allHosts) {
      const ref = host.props.ref;
      if (ref && typeof ref === 'object' && ref.current === host) ref.current = null;
    }
    for (const instance of instances.values()) {
      disposeInstance(instance);
    }
    instances.clear();
    allHosts = [];
    if (activeWasHost) document.activeElement = document.body;
  }

  function replayEffectsLikeStrictMode() {
    for (const instance of instances.values()) {
      for (const slot of instance.slots ?? []) {
        if (typeof slot.effect !== 'function') continue;
        if (typeof slot.cleanup === 'function') {
          const cleanup = slot.cleanup;
          slot.cleanup = undefined;
          cleanup();
        }
        slot.cleanup = slot.effect();
      }
    }
  }

  function findAll(predicate) {
    return allHosts.filter(predicate);
  }

  function find(predicate) {
    return allHosts.find(predicate);
  }

  function byClass(className) {
    return find(node => (
      typeof node.props.className === 'string'
      && node.props.className.split(/\s+/u).includes(className)
    ));
  }

  function findAllByTag(tag) {
    return findAll(node => node.tag === tag);
  }

  function clickByClass(className, event = {}) {
    const node = byClass(className);
    if (!node) throw new Error(`missing .${className}`);
    return node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, detail: 1, ...event });
  }

  function setSelect(index, value) {
    const node = findAllByTag('select')[index];
    if (!node) throw new Error(`missing select ${index}`);
    node.props.onChange({ target: { value } });
    render();
  }

  function setDraft(value) {
    const node = findAllByTag('textarea')[0];
    if (!node) throw new Error('missing textarea');
    node.props.onChange({ target: { value } });
    render();
  }

  function chooseAll({ effort = 'high', occasion = 'private', target = 'C' } = {}) {
    setSelect(0, effort);
    setSelect(1, occasion);
    setSelect(2, target);
  }

  // Dispatch a bubbling document-level event. The target defaults to the
  // focused element, as with a real key/paste event, and any handler return
  // values are collected so tests can await async OCR started from outside
  // the page.
  function dispatchDocumentEvent(type, event = {}) {
    const dispatched = {
      type,
      target: document.activeElement,
      defaultPrevented: false,
      preventDefault() {
        dispatched.defaultPrevented = true;
      },
      ...event,
    };
    const entries = listenerEntries.get(type) ?? [];
    const ordered = [
      ...entries.filter((entry) => entry.capture),
      ...entries.filter((entry) => !entry.capture),
    ];
    const results = [];
    for (const { handler } of ordered) {
      results.push(handler(dispatched));
    }
    return { event: dispatched, results };
  }

  return {
    moduleExports,
    context,
    locale,
    registered,
    unregistered,
    getSlot,
    renderSidebarIcon,
    document,
    headChildren,
    bodyChildren,
    listeners,
    listenerEntries,
    copied,
    execCalls,
    selectPanelCalls,
    fetchCalls,
    sessionHookCalls,
    createdUrls,
    revokedUrls,
    fileReader,
    effectCleanups,
    render,
    unmount,
    replayEffectsLikeStrictMode,
    findAll,
    find,
    byClass,
    findAllByTag,
    clickByClass,
    setSelect,
    setDraft,
    chooseAll,
    dispatchDocumentEvent,
    setCopyByExec(value) { copyByExec = value; },
    get retiredStateWrites() { return retiredStateWrites; },
    get sources() { return SOURCE; },
  };
}
