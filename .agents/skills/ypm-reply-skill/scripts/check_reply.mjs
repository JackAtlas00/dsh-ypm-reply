#!/usr/bin/env node
// 哈克回函 · 主稿自查（check_reply.mjs，F-09）
// 只查一段纯正文：字数 ≤ max（含标点）、句数 ≤ sentences、问号 ≤1、标点堆叠、禁用词、markdown、emoji、
// @（合法邮箱除外）、占位符（如〈…〉/[具体时间]/【待定】/<下周一>）。
// 默认按【可发】主稿口径（≤90 字、≤2 句）；【短版】请另传 --max 40；【换挡】请每行单独传 --max 90 --sentences 1（只传正文，去掉开头的「更软：/更硬：」前缀）。
//
// 用法（Windows 下建议用 --file，避免 PowerShell 5.1 管道编码问题）：
//   node check_reply.mjs --text "主稿…"
//   node check_reply.mjs --file "<主稿临时文本路径>"
//   （或者把主稿从 stdin 管道输入）
// 选项：
//   --max <n>             字数上限（含标点），默认 90
//   --sentences <n>       句数上限，默认 2
//   --banned "词1,词2/词3" 追加禁用词（支持 、 , ， ; ； / | 及句末标点 。！？!? 分隔）
//   --profile <路径>       个人档（默认读 ../profile.local.md，存在才读其「禁用词」）
//   --no-profile          不读个人档
//   --help, -h            显示本说明
// 输出：全部通过 → PASS（退出码 0）；否则逐条 FAIL: …（退出码 1）；用法错误退出码 2。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROFILE = path.join(HERE, '..', 'profile.local.md');

const DEFAULT_BANNED = [
  '辛苦了', '辛苦您了', '麻烦您了', '随便', '尽快',
  '回头再说', '包在我身上',
  '感谢您的信任', '非常理解您的情况', '我们非常重视',
  '我会尽快处理', '不好意思打扰您', '如有任何问题随时联系我',
  '让我们一起携手共进', '请您知悉', '您看这样是否可行',
  '赋能', '闭环', '抓手', '对齐颗粒度',
  '你越权了', '这事不归我管', '我不归你管', '我是管理岗', '你又不是我领导',
];

const HELP = `哈克回函 · 主稿自查（check_reply.mjs）

用法（Windows 下建议用 --file，避免 PowerShell 5.1 管道编码问题）：
  node check_reply.mjs --text "主稿…"
  node check_reply.mjs --file "<主稿临时文本路径>"
  （或者把主稿从 stdin 管道输入；请只传【可发】块内纯正文）

选项：
  --max <n>              字数上限（含标点），默认 90
  --sentences <n>        句数上限，默认 2
  --banned "词1,词2/词3" 追加禁用词（支持 、 , ， ; ； / | 及句末标点 。！？!? 分隔）
  --profile <路径>       个人档（默认读 ../profile.local.md，存在才读其「禁用词」）
  --no-profile           不读个人档
  --help, -h             显示本说明

口径说明：本脚本只校验传给它的那一段文字，默认按【可发】主稿（≤90 字、≤2 句）。
  【短版】请另传 --max 40；【换挡】请每行单独传 --max 90 --sentences 1（只传正文，去掉开头的「更软：/更硬：」前缀）。
  PASS 只代表这一段过了本检查器；四条红线与事实仍需人工把关。

输出：全部通过 → PASS（退出码 0）；否则逐条 FAIL: …（退出码 1）；用法错误退出码 2。`;

// 用法错误：抛给 main 的外层捕获，统一写 stderr 并设退出码 2（不在此处 process.exit，免得丢缓冲）。
class UsageError extends Error {}

function usageError(message) {
  throw new UsageError(message);
}

function parsePositiveInt(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) usageError(`${name} 需要正整数，收到：${value}`);
  return n;
}

// 占位写法不算禁用词：先移除整段占位括号（模板示例里的「、」不参与拆词），
// 再拆词；残留的尖括号 token 与「无 / 暂无」等同表过滤（OCR 第 32 / 33 / 41 轮复审）。
const BANNED_PLACEHOLDERS = new Set(['无', '暂无', '没有']);
const PLACEHOLDER_SEGMENT_RE = /〈[^〈〉]*〉|<[^<>]*>|＜[^＜＞]*＞|\{\{[^{}]*\}\}|｛[^｛｝]*｝|\{[^{}]*\}|[\[【［][^\]】］]*[\]】］]/gu;
const BANNED_SPLIT_RE = /[、,，;；/|。！？!?]+/u;
const BANNED_QUOTE_EDGE_RE = /^[「『“"'‘]+|[」』”"'’]+$/gu;
const LIST_ITEM_RE = /^(?:[-*+]\s+|\d+[.)、]\s*)/u;

function bannedTokens(raw) {
  return raw
    .replace(PLACEHOLDER_SEGMENT_RE, '、')
    .split(BANNED_SPLIT_RE)
    .map((x) => x.trim().replace(BANNED_QUOTE_EDGE_RE, '').trim())
    .filter(Boolean);
}

function isPlaceholderOnly(raw) {
  return bannedTokens(raw).every((word) => BANNED_PLACEHOLDERS.has(word));
}

function splitBanned(raw) {
  return bannedTokens(raw)
    .filter((w) => !/[〈〉<>＜＞{}｛｝]/.test(w))
    .filter((w) => !BANNED_PLACEHOLDERS.has(w));
}

// UTF-8 解码护栏（OCR 第 32 / 33 轮复审）：UTF-16 BOM、NUL、无法解码的字节一律报错而不是静默读成乱码。
function decodeUtf8OrDie(buf, where, what) {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    usageError(`${what}疑似 UTF-16 编码，请另存为 UTF-8 再检查：${where}`);
  }
  const text = buf.toString('utf8');
  if (text.includes('\u0000') || text.includes('\uFFFD')) {
    usageError(`${what}疑似不是 UTF-8 编码（含 NUL 或无法解码的字节），请另存为 UTF-8 再检查：${where}`);
  }
  return text;
}

function readProfileBanned(filePath) {
  let text;
  try {
    text = decodeUtf8OrDie(fs.readFileSync(filePath), filePath, '个人档');
  } catch (error) {
    if (error instanceof UsageError) throw error;
    usageError(`读不了个人档：${filePath}（${error.code || error.message}）`);
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const words = [];
  let found = false;
  let inList = false;
  let unparsedContent = false;
  const addWords = (rawValue) => {
    const parsed = splitBanned(rawValue);
    if (parsed.length === 0 && rawValue.trim() && !isPlaceholderOnly(rawValue)) {
      unparsedContent = true;
    }
    words.push(...parsed);
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    // 兼容「- 禁用词：…」「**禁用词**：…」「**禁用词**」「### 禁用词」后接 bullets 的写法。
    const isHeading = /^#{1,6}\s/.test(line);
    const isBoldHeading = /^(\*\*|__).+\1$/.test(line);
    const cleaned = line
      .replace(/^#{1,6}\s*/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/\*\*|__/g, '')
      .trim();
    const m = isHeading || isBoldHeading
      ? cleaned.match(/^禁用词(?:\s*[:：]\s*(.*))?$/)
      : cleaned.match(/^禁用词\s*[:：]\s*(.*)$/);
    if (m && !found) {
      found = true;
      const rest = (m[1] || '').trim();
      if (rest && !isPlaceholderOnly(rest)) {
        addWords(rest);
        inList = false;
      } else {
        inList = true;
      }
      continue;
    }
    if (inList) {
      if (line === '') continue;
      // 只收紧随「禁用词：」之后的列表项（无序或数字编号）；遇到标题、正文或下一个字段就结束。
      if (/^#{1,6}\s/.test(line)) break;
      if (!LIST_ITEM_RE.test(line)) {
        if (isPlaceholderOnly(line)) continue; // 占位示例行（含「：」）不是下一个字段
        if (!/^[^:：\n]{1,20}\s*[:：]/.test(line.replace(PLACEHOLDER_SEGMENT_RE, '').trim())) unparsedContent = true;
        break;
      }
      const item = line.replace(LIST_ITEM_RE, '').replace(/\*\*|__/g, '').trim(); // 列表项里的加粗标记同样清掉
      if (isPlaceholderOnly(item)) continue; // 占位示例里含「：」，不能当成下一个字段
      // 同一项里占位示例后还能跟真实禁用词；判断「下一个字段」前先剥掉占位段，
      // 否则示例里的「：」会令真实词及其后条目全部被静默丢弃（OCR 第 16 轮复审）。
      if (/^[^:：\n]{1,20}\s*[:：]/.test(item.replace(PLACEHOLDER_SEGMENT_RE, '').trim())) break;
      addWords(item);
    }
  }
  if (found && unparsedContent) {
    console.error(
      words.length === 0
        ? '提示：个人档「禁用词」字段里有内容，但没解析到具体词语（每行用「- 」或数字编号开头）；已按无个人禁用词检查。'
        : '提示：个人档「禁用词」字段里有未解析的行（每行用「- 」或数字编号开头），这些行里的词不会生效。'
    );
  }
  if (!found) {
    console.error('提示：个人档里没找到「禁用词」字段，已按无个人禁用词检查。');
    return [];
  }
  return words;
}

// URL 只吞 ASCII 里确定属于链接的字符：字母数字与 - . _ ~ : / ? # [ ] $ & + , ; = % ( )。
// 空白、中文、全角标点以及 @ * 引号/尖括号都不算 URL 字符：
// 紧贴 URL 的 @提及 或 *斜体* 不会被一起吞掉，仍会被后面的 @ / markdown 检查拦下（OCR 第 29 轮 M2）。
const URL_BODY_RE = /(?:\bhttps?:\/\/|\bwww\.)[A-Za-z0-9\-._~:/?#\[\]$&+,;=%()]+/gi;

// 无协议前缀的查询串（如 oa.corp.com/sheet?id=12）：只有 ? 后紧跟的串里带 = & / 才当作 URL 查询串，
// 避免把「文件.pdf?OK」这类半角问句吞掉；没被吞掉的 ? 仍照常按问号计数（OCR 第 29 轮 L8）。
const BARE_QUERY_RE = /(?<=[A-Za-z0-9/_.-])\?(?=[A-Za-z0-9_%&=/.-]*[=&/])[A-Za-z0-9_%&=/.-]+(?<![.,;:])/g;

function stripUrls(input) {
  return input
    .replace(URL_BODY_RE, (match) => {
      // 只还原单个句末标点；链接自带的 `...` 等成串点属于 URL 本身，不还原，避免误判标点堆叠（OCR 第 32 轮复审）。
      const trailing = (match.match(/(?<![.,!?;:])([.,!?;:])$/) || [''])[0];
      return `URL${trailing}`;
    })
    .replace(BARE_QUERY_RE, 'URL');
}

function stripValidEmails(input) {
  // 注意 lookbehind 里 「-」 要放在最后：写成 `%+-@` 会变成 + 到 @ 的字符区间，把 < > 等也当成词内字符，
  // 导致 <hr.team@corp.com> 这类尖括号里的合法邮箱永远匹配不上（OCR 第 29 轮 L9 根因之一）。
  return input.replace(
    /(?<![A-Za-z0-9._%+@-])[A-Za-z0-9_%+-](?:[A-Za-z0-9._%+-]*[A-Za-z0-9_%+-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}(?![A-Za-z0-9_%+-]|\.[A-Za-z0-9])/g,
    'EMAIL'
  );
}

const PLACEHOLDER_BRACKET_RE =
  /(?:[\[【［])\s*(?:待定|待确认|待填|待补充|待核|具体[^\]】］\n]{0,12}|回音时点|时点|时间|日期|期限|星期[一二三四五六日天xX?？]|周[一二三四五六日天xX?？]|下周[一二三四五六日天]?|[xX×*？?]{1,6}(?:哥|姐|总|老师|经理|同事|领导|部门|公司|月|日|号|点)?|某[一二三四五六七八九十百千万\w\u4e00-\u9fa5]{0,6}|请?填[^\]】］\n]{0,12}|此处[^\]】］\n]{0,12}|替换[^\]】］\n]{0,12}|占位[^\]】］\n]{0,12}|您的?[^\]】］\n]{0,8}|对方[^\]】］\n]{0,8}|领导姓名|同事姓名|姓名|人名|称呼|部门名?称?|公司名?称?|项目名?称?|TBD|TODO)\s*(?:[\]】］])/iu;
// 尖括号占位符不把含 @ 的写法当占位符（如合法邮箱 <hr.team@corp.com>；OCR 第 29 轮 L9），
// 也不把尖括号 autolink 写法（<https://…> / <www.…>）当占位符（OCR 第 31 轮复审）。全角 ＜＞ 同样认（OCR 第 33 轮复审）。
const PLACEHOLDER_ANGLE_RE = /[<＜](?![=\s\d])(?!(?:https?:\/\/|www\.))[^<>＜＞，。！？；：\n@]{1,20}(?<!\s)[>＞]/iu;
// 花括号占位符同时认全角 ｛｝（OCR 第 33 轮复审）。
const PLACEHOLDER_CURLY_RE =
  /(?:\{\{|｛｛)[^}｝]*(?:\}\}|｝｝)|[\{｛]\s*(?:待定|待确认|待填|具体[^}｝\n]{0,12}|时间|日期|时点|称呼|姓名|TODO|TBD)\s*[\}｝]/iu;

function main() {
  const args = process.argv.slice(2);
  let text = null;
  let file = null;
  let maxChars = 90;
  let maxSentences = 2;
  let profilePath = DEFAULT_PROFILE;
  let readProfile = true;
  let profileGiven = false;
  let noProfileGiven = false;
  const extraBanned = [];

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const next = () => {
      if (i + 1 >= args.length) usageError(`${a} 后面缺少参数。用 --help 看用法。`);
      i += 1;
      return args[i];
    };
    if (a === '--text') text = next();
    else if (a === '--file') file = next();
    else if (a === '--max') maxChars = parsePositiveInt(next(), '--max');
    else if (a === '--sentences') maxSentences = parsePositiveInt(next(), '--sentences');
    else if (a === '--banned') {
      // 与个人档禁用词共用 splitBanned：模板占位（〈…〉/「无」等）同样不算数（OCR 第 29 轮 L7）。
      extraBanned.push(...splitBanned(next()));
    } else if (a === '--profile') {
      profilePath = next();
      profileGiven = true;
      readProfile = true;
    } else if (a === '--no-profile') {
      noProfileGiven = true;
      readProfile = false;
    } else if (a === '--help' || a === '-h') {
      console.log(HELP);
      return;
    } else usageError(`不认识的参数：${a}。用 --help 看用法。`);
  }

  if (text !== null && file !== null) usageError('--text 和 --file 只能给一个。');
  if (profileGiven && noProfileGiven) usageError('--profile 和 --no-profile 只能给一个。');

  let raw;
  if (text !== null) {
    raw = text;
  } else if (file !== null) {
    let buf;
    try {
      buf = fs.readFileSync(file);
    } catch (error) {
      if (error.code === 'ENOENT') usageError(`找不到要检查的文件：${file}`);
      usageError(`读不了要检查的文件：${file}（${error.code || error.message}）`);
    }
    // PowerShell 5.1 的 `>` / Out-File 默认 UTF-16LE（BOM FF FE）：按 utf8 读会变成乱码，甚至静默 PASS，先挡下来（OCR 第 32 轮复审）。
    raw = decodeUtf8OrDie(buf, file, '文件');
  } else {
    if (process.stdin.isTTY) usageError('没有输入：用 --text、--file 或管道给一段主稿。用 --help 看用法。');
    try {
      raw = fs.readFileSync(0, 'utf8');
    } catch (error) {
      usageError('读取 stdin 失败，请改用 --text 或 --file（Windows 下建议用 --file）。');
    }
  }

  // --text / stdin 走 PowerShell 5.1 管道时可能被按 GBK / UTF-16LE 编码，读成乱码或 U+FFFD 也同样要挡（OCR 第 33 轮复审）。
  if (file === null && (String(raw).includes('\u0000') || String(raw).includes('\uFFFD'))) {
    usageError('输入疑似不是 UTF-8 编码（含 NUL 或无法解码的字节）：Windows 下建议另存为 UTF-8 文件并用 --file 传入。');
  }

  const s = String(raw).replace(/\r\n?/g, '\n').trim();
  const fails = [];

  // Validate an explicit profile even when the draft is empty: a bad path is
  // a usage error (exit 2), not a content failure (OCR 第 36 轮复审).
  let profileBanned = [];
  if (readProfile) {
    let st = null;
    try {
      st = fs.statSync(profilePath);
    } catch (error) {
      if (error.code === 'ENOENT') {
        if (profileGiven) usageError(`找不到个人档：${profilePath}`);
      } else {
        usageError(`读不了个人档：${profilePath}（${error.code || error.message}）`);
      }
    }
    if (st) {
      if (!st.isFile()) usageError(`个人档不是文件：${profilePath}`);
      profileBanned = readProfileBanned(profilePath);
    }
  }

  if (!s) {
    fails.push('主稿为空');
  } else {
    if (
      /【\s*(?:可发|短版|换挡|发之前)\s*】/.test(s) ||
      /^\s*(?:更软|更硬|说明)\s*[:：]/m.test(s) ||
      /^\s*(?:——|—|--)\s*[HM]-\d{2}\b/m.test(s) ||
      /^\s*彩蛋\s*[·.・:：]/m.test(s)
    ) {
      fails.push('误传回复包块标记（请只传【可发】块内纯正文）');
    }

    const length = Array.from(s).length;
    if (length > maxChars) {
      fails.push(`字数 ${length} 超过上限 ${maxChars}（含标点）`);
    }

    const sNoUrl = stripUrls(s);

    // 句末闭合引号/括号不能单独算一句（如：我问：“现在方便吗？”他说：“明天可以。” → 2 句）。
    const chunks = sNoUrl
      .split(/[。！？!?]+/)
      .map((x) => x.trim())
      .filter((x) => x.replace(/[\s”’」』）)\]】》'"]+/g, '') !== '');
    const sentences = chunks.length;
    if (sentences > maxSentences) {
      fails.push(`句数 ${sentences} 超过上限 ${maxSentences}`);
    }

    const questions = (sNoUrl.match(/[？?]/g) || []).length;
    if (questions > 1) {
      fails.push(`问号 ${questions} 个（最多 1 个）`);
    }

    // 标准单个中文省略号 ……（两个 U+2026）与单 … 放行；三个及以上 ………、半角 ...、句号叠用 。。 等判为省略号堆叠。
    if (/…{3,}|……\s+……|\.{3,}|。{2,}|[·•]{3,}/.test(sNoUrl)) {
      fails.push('标点堆叠（省略号堆叠）');
    }
    if (/[！!]{2,}|[？?][！!]|[！!][？?]/.test(sNoUrl)) {
      fails.push('标点堆叠（连用感叹号）');
    }

    const markdownRules = [
      [/`/, '反引号', s],
      [/\*\*|(?:^|[^\p{L}\p{N}_])__(?![\s_])[^\n]+?(?<![\s_])__(?![\p{L}\p{N}_])/u, '加粗标记', sNoUrl],
      [/~~[^~\n]+~~/, '删除线', sNoUrl],
      [/(?:^|[^*\d])\*(?![*\s])(?:[^\s*\n]|[^\s*\n][^*\n]*?[^\s*\n])\*(?![*\d])/, '斜体标记', sNoUrl],
      [/(?:^|[^\p{L}\p{N}_])_(?![\s_])(?:[^\s_\n]|[^\s_\n][^_\n]*?[^\s_\n])_(?![\p{L}\p{N}_])/u, '斜体标记', sNoUrl],
      [/^\s{0,3}#{1,6}\s/m, '标题', s],
      [/^\s{0,3}[-*+]\s/m, '列表', s],
      [/^\s{0,3}\d+\.\s/m, '有序列表', s],
      [/^\s{0,3}>\s+/m, '引用', s],
      [
        /!?\[[^\]]*\]\(\s*(?:[a-zA-Z][a-zA-Z0-9+.-]*:|www\.|#|[^)\s]*[\/\\]|[A-Za-z0-9_.-]+\.[A-Za-z]{2,10}(?=[?#/\s)]|$))[^)]*\)/i,
        '链接',
        s,
      ],
      [/^\s*\|.*\|\s*$/m, '表格', s],
      [/^\s*---+\s*$/m, '分隔线', s],
    ];
    for (const [re, name, target] of markdownRules) {
      if (re.test(target)) fails.push(`夹带 markdown（${name}）`);
    }

    // 不再整段扫 U+2600–27BF：✓ ✗ ★ ☆ ♡ 等默认文本呈现的符号不是 emoji，扫进去会误伤（OCR 第 32 轮复审）。
    if (
      /\p{Emoji_Presentation}|[\u{1F000}-\u{1FAFF}]|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3|\uFE0F/u.test(s)
    ) {
      fails.push('夹带 emoji');
    }

    if (/[@＠]/.test(stripValidEmails(sNoUrl))) {
      fails.push('夹带 @');
    }

    if (
      /〈[^〉]*〉/.test(s) ||
      PLACEHOLDER_CURLY_RE.test(s) ||
      PLACEHOLDER_ANGLE_RE.test(s) ||
      PLACEHOLDER_BRACKET_RE.test(s)
    ) {
      fails.push('残留占位符（如〈…〉、[具体时间]、【待定】、<下周一>）');
    }

    const banned = new Set(DEFAULT_BANNED);
    for (const w of extraBanned) banned.add(w);
    for (const w of profileBanned) banned.add(w);
    for (const w of banned) {
      if (w && s.includes(w)) fails.push(`含禁用词「${w}」`);
    }
  }

  if (fails.length) {
    for (const f of fails) console.log(`FAIL: ${f}`);
    // 不调用 process.exit：设退出码后正常返回，让 stdout 在进程结束时完整刷出（OCR 第 29 轮 L12/L13）。
    process.exitCode = 1;
    return;
  }

  console.log('PASS');
}

try {
  main();
} catch (error) {
  if (error instanceof UsageError) {
    console.error(error.message);
    process.exitCode = 2;
  } else {
    throw error;
  }
}
