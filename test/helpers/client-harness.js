/**
 * A deliberately small React-hooks test harness for client.js.
 *
 * It is not a general React renderer. It implements only the hooks and element
 * shapes used by this plugin, which lets the real client module run in Node's
 * VM without installing dependencies or spawning a browser. Effects run after
 * rendering, state updates are applied on the next harness.render(), and
 * refs are attached to the harness host objects like React refs: each render
 * clears the previous hosts' refs before reattaching the live ones. Host
 * elements expose a focus() method so optional browser focus behavior and
 * the client's post-request focus restoration can be asserted.
 */

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SOURCE = readFileSync(new URL('../../client.js', import.meta.url), 'utf8');
export const SUCCESS_REPLY = '【可发】\n王哥，我这边核对后给您回音。\n\n【短版】\n我核对后回您。';

export function createClientHarness(options = {}) {
  let loaded;
  let React;
  let moduleExports;
  let activeInstance;
  let nextId = 0;
  let allHosts = [];
  let pendingEffects = [];
  let lastRenderArgs = {};
  let retiredStateWrites = 0;
  const instances = new Map();
  const headChildren = [];
  const bodyChildren = [];
  const listeners = new Map();
  const copied = [];
  const execCalls = [];
  let copyByExec = true;
  const clipboardWrite = options.clipboardWrite ?? (async (text) => { copied.push(text); });
  const remoteExecute = options.execute ?? (async () => ({
    ok: true,
    value: { commandId: 'cmd-1', result: { kind: 'success', text: SUCCESS_REPLY } },
  }));
  const effectCleanups = [];
  const registered = [];
  const locale = { ns: undefined, dict: undefined };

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
    },
    body: {
      appendChild(node) {
        node.parent = bodyChildren;
        bodyChildren.push(node);
        return node;
      },
    },
    createElement: makeNode,
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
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
      instance = { key, slots: [], disposed: false };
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

  function expand(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return [];
    if (typeof node === 'string' || typeof node === 'number') return [];
    if (Array.isArray(node)) {
      const expanded = [];
      for (const child of node) expanded.push(...expand(child));
      return expanded;
    }
    if (node.__kind === 'portal') {
      return expand(node.children);
    }
    if (node.__kind !== 'element') throw new Error('unexpected node from client');
    if (typeof node.type === 'function') {
      const instance = componentInstance(node);
      const previous = activeInstance;
      activeInstance = instance;
      instance.cursor = 0;
      let rendered;
      try {
        const { key: _key, ...props } = node.props;
        rendered = node.type(props);
      } finally {
        activeInstance = previous;
      }
      return expand(rendered);
    }
    if (node.type === React.Fragment) {
      return expand(node.props.children);
    }
    const host = {
      tag: node.type,
      props: node.props,
      focusCalls: 0,
      children: [],
      focus() {
        this.focusCalls += 1;
        document.activeElement = this;
      },
      contains(candidate) {
        return candidate === this || this.children.includes(candidate);
      },
    };
    allHosts.push(host);
    if (node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = host;
    host.children = expand(node.props.children);
    return [host, ...host.children];
  }

  const windowObject = {
    __ModuleLoader__: {
      load(definition) {
        loaded = definition;
      },
    },
  };

  runInNewContext(SOURCE, {
    window: windowObject,
    document,
    navigator,
    console,
  }, { filename: 'client.js' });
  if (!loaded || loaded.id !== 'dsh-ypm-reply' || typeof loaded.factory !== 'function') {
    throw new Error('client.js did not register the expected module');
  }
  moduleExports = loaded.factory((name) => {
    if (name === 'react') return React;
    if (name === 'react-dom') {
      return {
        createPortal(children, container) {
          return { __kind: 'portal', children, container };
        },
      };
    }
    throw new Error(`unexpected client require: ${name}`);
  });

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
    },
    slots: {
      inject(name, factory) {
        if (name !== 'conversation.composer.dock') throw new Error(`unexpected slot ${name}`);
        return factory();
      },
      register(definition, component) {
        registered.push({ definition, component });
        return () => {};
      },
    },
    remote: {
      commands: {
        execute(...args) {
          return remoteExecute(...args);
        },
      },
    },
  };
  moduleExports.apply(context);

  function translate(language, key, params = {}) {
    const template = locale.dict?.[language]?.[key];
    if (template === undefined) return key;
    return template.replace(/\{(\w+)\}/g, (placeholder, name) => (
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder
    ));
  }

  function render(args) {
    if (args !== undefined) lastRenderArgs = { ...lastRenderArgs, ...args };
    const sessionId = lastRenderArgs.sessionId ?? 'session-a';
    const language = lastRenderArgs.language ?? 'zh';
    const t = (key, params) => translate(language, key, params);
    for (const host of allHosts) {
      const ref = host.props.ref;
      if (ref && typeof ref === 'object' && ref.current === host) ref.current = null;
    }
    allHosts = [];
    pendingEffects = [];
    const { component } = registered[0];
    const element = component({
      sessionId,
      t,
    });
    expand(element);
    const queued = pendingEffects;
    pendingEffects = [];
    for (const { slot, fn } of queued) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = fn();
      slot.effect = fn;
    }
    return allHosts;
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

  return {
    moduleExports,
    context,
    locale,
    registered,
    document,
    headChildren,
    bodyChildren,
    listeners,
    copied,
    execCalls,
    effectCleanups,
    render,
    replayEffectsLikeStrictMode,
    findAll,
    find,
    byClass,
    findAllByTag,
    clickByClass,
    setSelect,
    setDraft,
    chooseAll,
    setCopyByExec(value) { copyByExec = value; },
    get retiredStateWrites() { return retiredStateWrites; },
    get sources() { return SOURCE; },
  };
}
