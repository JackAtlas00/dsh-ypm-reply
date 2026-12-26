import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PluginInputError, parseGeneratePayload } from './lib/contract.js';
import { collectReply, loadAssets, ModelReplyError, SKILL_NAME, SKILLS_DIR } from './lib/runtime.js';

const rootDir = dirname(fileURLToPath(import.meta.url));

export const inject = ['skills', 'commands', 'llm'];

/**
 * Host half of dsh-ypm-reply: register the packaged skill and a command the
 * client half can call. Model choice is read from the current session; only
 * the request-local reasoning effort comes from the floating window's
 * validated payload. No global default, profile or session model event is
 * written by this plugin.
 */
export function apply(ctx) {
  let assets;
  try {
    assets = loadAssets(rootDir);
  } catch (error) {
    throw new Error('dsh-ypm-reply: 插件资源加载失败，请重新安装完整的插件包。', { cause: error });
  }

  ctx.effect(() => ctx.skills.register({
    name: SKILL_NAME,
    description: assets.skillDescription,
    content: assets.skillBody,
    source: 'bundled',
    provider: 'dsh-ypm-reply',
    path: assets.skillPath,
    resourceBase: { kind: 'directory', path: join(rootDir, ...SKILLS_DIR.split('/')) },
    invocation: { modelInvocable: true, userInvocable: true },
  }));

  ctx.effect(() => ctx.commands.register({
    name: 'ypm-reply',
    description: '用「哈克回函」浮窗选定的发送场合与目标生成回函（请从浮窗发起）。',
    recordInput: false,
    handler: async (invocation) => {
      try {
        const payload = parseGeneratePayload(invocation.rawInput);
        const model = invocation.agent?.model?.current?.();
        const text = await collectReply({
          llm: ctx.llm,
          model,
          payload,
          assets,
          signal: invocation.signal,
        });
        return { kind: 'success', text };
      } catch (error) {
        if (error instanceof PluginInputError || error instanceof ModelReplyError) {
          return { kind: 'error', text: error.message };
        }
        ctx.logger?.warn?.('dsh-ypm-reply: 生成回函时发生未预期的错误', error);
        return { kind: 'error', text: '生成回函时遇到意外错误，请再试一次。' };
      }
    },
  }));
}
