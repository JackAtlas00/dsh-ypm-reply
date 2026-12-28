/**
 * The only place where the host adapter reads DSH's Cordis context.
 * Everything returned here is an explicit, request-local port object.
 */

function createSafeLogger(logger) {
  if (!logger) return undefined;
  try {
    if (typeof logger.warn !== 'function') return undefined;
  } catch {
    return undefined;
  }
  return Object.freeze({
    warn(...args) {
      try {
        logger.warn(...args);
      } catch {
        // 告警失败不得中断 OCR 降级、命令错误处理或插件加载。
      }
    },
  });
}

export function readOptionalLogger(ctx) {
  try {
    return createSafeLogger(ctx?.logger);
  } catch {
    return undefined;
  }
}

/**
 * Log a warning through the host context without letting a throwing logger
 * getter or `warn` implementation break plugin loading, route handling or
 * command error handling.
 */
export function warnSafely(ctx, ...args) {
  try {
    readOptionalLogger(ctx)?.warn(...args);
  } catch {
    // Optional service lookup itself must not throw just because logging does.
  }
}

export function resolveOptionalService(ctx, name) {
  if (!ctx) return undefined;
  // Keep the `ctx.get` property access inside the try as well: a getter that
  // throws must degrade to "service unavailable" instead of escaping.
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name];
  } catch (error) {
    warnSafely(ctx, `dsh-ypm-reply: 读取可选服务 ${name} 失败`, error);
    return undefined;
  }
}

/** Read the current default model selection without mutating it. */
export function readDefaultSelection(ctx) {
  try {
    return resolveOptionalService(ctx, 'agentDefaultModel')?.currentSelection?.();
  } catch (error) {
    warnSafely(ctx, 'dsh-ypm-reply: 读取默认模型配置失败', error);
    return undefined;
  }
}

/**
 * Build fresh OCR ports for one request. Services are deliberately resolved
 * per request so a Cordis proxy is never cached across plugin reloads.
 */
export function createOcrPorts(ctx) {
  return {
    llm: resolveOptionalService(ctx, 'llm'),
    attachments: resolveOptionalService(ctx, 'attachments'),
    defaultSelection: readDefaultSelection(ctx),
    logger: readOptionalLogger(ctx),
  };
}
