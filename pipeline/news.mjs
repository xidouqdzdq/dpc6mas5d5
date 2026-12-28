// 新闻流水线：抓官方源 → 模型打分 + 译中文标题 → 抓原文写导读 + 中文正文 → 写 news/ 下的 JSON
// 运行：npm ci && node pipeline/news.mjs；GitHub Actions 每 2 小时跑一次（.github/workflows/news.yml）
// 模型走 Anthropic SDK 的环境变量：ANTHROPIC_API_KEY、ANTHROPIC_BASE_URL；ANTHROPIC_MODEL 换打分模型，WRITE_MODEL 换写正文的模型。没 key 也能跑，只是不打分
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBlog } from './blog.mjs';
import { collectNews } from './sources.mjs';

const DIR = 'news';
const CACHE = `${DIR}/cache.json`;
const UA = 'Mozilla/5.0 (compatible; news-bot/0.1)';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
// 12-17 用户：每条新闻都在站内有完整中文正文（点了不跳别人网站），正文用便宜的 Haiku 写；打分仍用 MODEL
const WRITE_MODEL = process.env.WRITE_MODEL || 'claude-haiku-5-5';
const DAILY_MAX = 400; // 每天最多写 400 篇，封顶模型费用（12-20 加国际媒体，150 → 250；12-24 再加 12 个源，→ 400）
const RECENT_MS = 48 * 3600e3;
export const TRIES = 3; // 抓不到原文或没写成的，每轮再试一次，最多 3 次（48 小时内）
const CO_MIN = 3; // 7 天内被 3 条以上新闻提到的公司才建档，免得一次性提到的小公司刷进公司表 // 只处理 48 小时内的新闻，首次运行不回填整周

// ---------- 上游数据不可信：url 会被抓取并输出到页面 ----------
const BLOCKED_HOSTS = ['x.com', 'twitter.com', 'v2ex.com'];
const BLOCKED_TITLE_RE = /社区公告|[【[](?:广告|推广|赞助|AD|PR|Sponsored)[】\]]|^(?:广告|推广|赞助)[:：\s|]/i;
const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)|\.(local|internal|localhost)$/i;

export function publicHttp(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && !PRIVATE_HOST_RE.test(u.hostname.replace(/\.+$/, ''));
  } catch {
    return false;
  }
}

export function keep(item) {
  if (typeof item?.id !== 'string' || !/^[a-z0-9]{8,64}$/i.test(item.id) || !publicHttp(item.url)) return false;
  const host = new URL(item.url).hostname.toLowerCase().replace(/\.+$/, '');
  return (
    !BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`)) &&
    ![item.title, item.title_zh].some((t) => BLOCKED_TITLE_RE.test(t || ''))
  );
}

// ---------- 文本 ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });

export function htmlToText(html) {
  html = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' ');
  // 优先取正文区域：<article>，或公众号文章的 js_content
  const main = /<article\b[\s\S]*<\/article>/i.exec(html)?.[0] ?? /<[^>]*\bid=["']js_content["'][\s\S]*/i.exec(html)?.[0] ?? html;
  return decode(main.replace(/<br\s*\/?>|<\/(?:p|div|li|h\d|section|tr)>/gi, '\n').replace(/<[^>]*>/g, ' '))
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n\s*/g, '\n')
    .trim();
}

export function parseJson(s) {
  try {
    return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
}

// 行业 id 和网站资讯页右栏的“行业”一一对应，改这里要两边一起改
export const INDUSTRIES = { dev: '程序开发', sci: '学术科研', med: '医疗生物', fin: '金融量化', game: '游戏', film: '影视音乐设计', shop: '电商营销', edu: '教育', law: '法律', auto: '汽车机器人', sec: '网络安全', mil: '军工航天', work: '办公职场' };

// 打分结果每项是 [分数, "中文标题", ["公司"], ["行业"]]，也兼容只给数字；分数夹到 0～10，标题截断防模型乱写，公司最多 5 个
export function scoreOf(v) {
  const [s, zh, co, ind] = Array.isArray(v) ? v : [v];
  return [
    Math.min(10, Math.max(0, Math.round(Number(s)) || 0)),
    typeof zh === 'string' ? zh.trim().slice(0, 120) : '',
    Array.isArray(co) ? [...new Set(co.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim().slice(0, 40)))].slice(0, 5) : [],
    Array.isArray(ind) ? [...new Set(ind.filter((i) => Object.hasOwn(INDUSTRIES, i)))].slice(0, 2) : null, // 没给就是 null，网站退回按标题关键词分
  ];
}

// 新抓的在前；旧条目没过期、没重复的补进来，按时间倒序
export function mergeFeed(fresh, old = [], windowMs, now = Date.now()) {
  const was = new Map(old.map((it) => [it.id, it.published_at]));
  fresh = fresh.map((it) => (it.site_id === 'gh-hot' && was.has(it.id) ? { ...it, published_at: was.get(it.id) } : it)); // 热门项目按第一次上榜算时间，不然每轮都排最前
  const ids = new Set(fresh.map((it) => it.id));
  const hot = {}; // 热门项目每天最多留 3 个，免得占满列表
  return [...fresh, ...old.filter((it) => !ids.has(it.id) && now - Date.parse(it.published_at) < windowMs)].filter((it) => it.site_id !== 'gh-hot' || (hot[day(it.published_at)] = (hot[day(it.published_at)] || 0) + 1) <= 3).sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
}

// 公司资料清洗：别名会拼进站点的匹配正则、域名会被抓图标，都要限长限字符
export function profileOf(v) {
  if (!v || typeof v !== 'object') return null;
  const str = (x, re) => (typeof x === 'string' && re.test(x.trim()) ? x.trim() : null);
  const zh = str(v.zh, /^.{1,20}$/);
  const aliases = (Array.isArray(v.aliases) ? v.aliases : []).map((a) => str(a, /^[^\n]{2,30}$/)).filter(Boolean).slice(0, 6);
  if (!zh || !aliases.length) return null;
  return { zh, aliases, domain: str(v.domain, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i)?.toLowerCase() || null, cc: str(v.cc, /^[A-Z]{2}$/), ticker: str(v.ticker, /^[A-Z0-9.]{1,12}$/) };
}

// 把不在窗口里的文章从 cache 里取出来，按北京日期分组：{ "2026-12-11": { id: {title, summary, body, time, …, score, ind} } }
export function takeExpired(cache, live) {
  const out = {};
  for (const [id, v] of Object.entries(cache.items)) {
    if (live.has(id)) continue;
    (out[day(v.time)] ??= {})[id] = { ...v, score: cache.scores[id] ?? null, ind: cache.ind?.[id] ?? null };
    delete cache.items[id];
  }
  return out;
}

const titleOf = (it) => it.title_zh || it.title || '';
const day = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

async function fetchText(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
    // 跳转后再查一次地址，防止被引到内网
    if (!r.ok || !publicHttp(r.url) || !/html/i.test(r.headers.get('content-type') || '')) return '';
    const buf = Buffer.from(await r.arrayBuffer());
    // 少数中文站仍是 GBK：按响应头或 <meta charset> 解码
    const cs = /charset=["']?([\w-]+)/i.exec(`${r.headers.get('content-type')} ${buf.toString('latin1', 0, 4096)}`)?.[1];
    let html;
    try {
      html = new TextDecoder(cs || 'utf-8').decode(buf);
    } catch {
      html = buf.toString('utf8');
    }
    // shortcut: 只给模型前 20000 字（新闻要点在开头），要做长文深度解读时去掉截断
    // 有的站把相关推荐放进 <article>、正文在外面：取出来太短就改取整页
    const main = htmlToText(html), all = main.length < 500 ? htmlToText(html.replace(/<\/?article\b[^>]*>/gi, '')) : '';
    return (all.length > main.length ? all : main).slice(0, 20000);
  } catch {
    return '';
  }
}

// ---------- 模型：打分、写摘要（SCORE_PROMPT 原文会写进 news/METHOD.md） ----------
export const SCORE_PROMPT = `你是中文 AI 资讯站的编辑。下面每行是一条新闻（编号. [来源] 标题），按“对关注 AI 的中文开发者和从业者有多值得点开读”打 0-10 分：
- 9-10：行业大事，如重要模型或产品发布、重大研究突破、头部公司重大动态
- 7-8：值得一读，如有信息量的技术进展、实用工具、深度分析
- 4-6：一般
- 0-3：标题党、广告软文、活动招聘、和 AI 关系不大
同一事件有多条报道时，只给信息最全的一条高分；信息量相当时给官方原文或国际媒体那条，不给转述的。要严格：通常只有约 5% 的新闻该得 8 分以上。
同时把标题译成准确简洁的中文（已是中文的照抄，产品名、型号保留原文，不加感叹号和标题党词汇）。
再列出标题里提到的公司（只要公司，不要产品、人名、媒体；用公司常用英文名，如 Alibaba、ByteDance、Samsung；产品要换成它的公司，如 ChatGPT 写 OpenAI；没有就给空数组）。
再标出这条新闻主要写给哪些行业的人看，最多 2 个，只能用这些代号：${Object.entries(INDUSTRIES).map(([k, n]) => `${k}=${n}`).join('、')}。要这个行业的人真用得上才标；只是模型发布、公司动态、融资这类通用 AI 新闻给空数组。
只输出一个 JSON 对象，键是编号，值是 [整数分数, "中文标题", ["公司"], ["行业代号"]]，例如 {"1":[7,"OpenAI 发布 GPT-6.3 Astra",["OpenAI"],[]],"2":[5,"……",[],["game"]]}。

`;

// 新公司建档：只对反复出现的公司问一次，结果永久缓存在 cache.profiles（非 AI 相关的记 null，不再问）
const companyPrompt = (names) => `下面是最近 AI 新闻里反复出现的公司名。给每家建一份资料，只输出一个 JSON 对象，键是原名，值是：
{"zh":"中文常用简称（如 三星、软银；没有通行中文名就用英文名）","aliases":["标题里可能出现的写法，中英文都列，如 三星、Samsung"],"domain":"官网主域名，如 samsung.com","cc":"总部所在国家两位代码，如 KR","ticker":"主要上市地的股票代码，美股如 NVDA、港股如 0700.HK、A 股如 600519.SS、韩股如 005930.KS；未上市写 null"}
不是公司、或和 AI 行业基本无关的，值写 null。不确定的字段写 null，不要编造。

${names.join('\n')}`;

// 同一件事几家都报（12-20 用户：头条重复）：每次把 48 小时内的中文标题给模型，标出哪几条是同一件事
const eventPrompt = (titles) => `下面每行是一条新闻（编号. 标题｜导读）。标题没写清是什么事的，看导读判断。找出报道同一件具体事情的新闻，归成一组。
- 同一组：同一次发布、同一项声明、同一份论文、同一笔交易、同一起事故，措辞、角度、侧重点不同也算；主要内容就是复述这件事加几句各方反应的也算
- 不同组：同一家公司的不同产品或不同动态；只是话题相近；事情之后出现的新进展（如发布之后的跑分、起诉之后的判决）；一篇里汇总好几件事的日报、周报
- 拿不准就不要归在一起
只输出一个 JSON 对象，只列 2 条以上的组：{"groups":[[3,17,42],[8,9]]}；没有就输出 {"groups":[]}。

${titles.map((t, i) => `${i + 1}. ${t}`).join('\n')}`;

// 模型给的分组 → { 新闻 id: 事件 id }。items 按时间从早到晚；事件 id 用组里最早那条的 id，组员里有上次已归过、起头那条已滚出 48 小时的，沿用旧的，免得拆开
export function eventsOf(groups, items, old = {}) {
  const ids = new Set(items.map((it) => it.id)), out = {};
  for (const g of Array.isArray(groups) ? groups : []) {
    const m = [...new Set((Array.isArray(g) ? g : []).filter((n) => Number.isInteger(n) && items[n - 1]))].sort((a, b) => a - b).map((n) => items[n - 1].id).filter((id) => !out[id]);
    if (m.length < 2) continue;
    const key = m.map((id) => old[id]).find((k) => k && !ids.has(k)) ?? m[0];
    for (const id of m) out[id] = key;
  }
  // 起头那条已经滚出去的旧组，剩下的成员照旧
  for (const it of items) if (!out[it.id] && old[it.id] && !ids.has(old[it.id])) out[it.id] = old[it.id];
  return out;
}

// 日、韩、德文原文时写稿模型偶尔不译、直接用原文语言写（12-20 出过 14 篇），写完都要过这一关
export const isZh = (t) => {
  const s = String(t || ''), n = (re) => (s.match(re) || []).length;
  const han = n(/[\u4e00-\u9fff]/g), kana = n(/[\u3041-\u30fa\uac00-\ud7af]/g);
  return han >= 2 && han >= n(/[a-zà-ÿ][\w.-]*/gi) && kana <= han * 0.1; // 英文按词数比，免得产品名多的中文被误判
};
const zhArticle = (v) => isZh(v.summary) && (!v.body || isZh(v.body));

const summaryPrompt = (it, text) => `下面是一篇新闻网页的文字，可能夹杂导航、广告等无关内容。
原标题：${titleOf(it)}
来源：${it.site_name || it.source || ''}

不管原文是英文、日文、韩文、德文还是别的语言，title、summary、body 一律用简体中文写。
输出一个 JSON 对象：{"title":"中文标题","summary":"一句话导读","body":"中文正文"}
- title：准确简洁的中文标题，不用感叹号和标题党词汇
- summary：一句话导读，说清谁做了什么、最关键的数字
- body：用你自己的中文把这篇新闻完整讲一遍，读者看完不用再看原文。原文的事实、数字、人物、产品、来龙去脉都要写到，按原文的结构分段，段落之间空一行，原文有小节时可以用“## 小标题”。不要逐句直译，不要照抄原文句子，不评论，不编造原文没有的内容。产品名、型号、人名保留原文。不要出现任何媒体或网站的名字（包括这篇的来源），不写“某某 X 月 X 日消息”“据某某报道”“某某注”这类话，直接陈述事实。篇幅跟原文信息量相当，一般 400 到 1500 字
- 如果读不到这条新闻的正文，输出 {"title":"","summary":"","body":""}

网页文字：
${text}`;

let client;
let llmDown = !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN;
// 返回模型文本；拒答返回 ''；出错返回 null 并停掉本次后续调用（SDK 已自带重试，再错多半是凭证或额度问题）
async function ask(prompt, model = MODEL, max = 16000, effort = 'low') {
  if (llmDown) return null;
  const req = { model, max_tokens: max, messages: [{ role: 'user', content: prompt }] };
  try {
    client ??= new Anthropic();
    // effort 和拒答兜底只对 Claude 模型加（Haiku 没有服务端兜底）；兼容接口的其他模型不一定认这些参数
    const res = model.startsWith('claude-haiku')
      ? await client.messages.stream({ ...req, output_config: { effort: 'low' } }).finalMessage() // 长回答必须流式
      : model.startsWith('claude-')
      ? await client.beta.messages.create({
          ...req,
          output_config: { effort },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        })
      : await client.messages.create(req);
    if (res.stop_reason === 'max_tokens') console.warn(`模型回答被截断（上限 ${max}）`);
    if (res.stop_reason === 'refusal') return '';
    return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  } catch (e) {
    llmDown = true;
    console.warn(`模型调用失败，本次跳过打分和摘要：${e.message}`);
    return null;
  }
}

async function summarize(it, cache, feedText = '') {
  const page = await fetchText(it.url);
  const own = page.length < 500 && feedText.length > page.length, text = own ? feedText : page;
  const failed = () => { cache.fail[it.id] = (cache.fail[it.id] || 0) + 1; };
  // 抓不到正文的不写；没有正文的条目网站不显示，补写成功才上站。订阅源自带的短文是全文，不受 200 字限制
  if (!own && text.length < 200) return failed();
  let r;
  for (let n = 0; n < 2; n++) {
    const out = await ask(summaryPrompt(it, text) + (n ? '\n\n上一次没有用中文写。这次 title、summary、body 必须全部是简体中文。' : ''), WRITE_MODEL);
    if (out === null) return; // 模型不可用，下次再试
    r = parseJson(out);
    if (!r?.summary || zhArticle(r)) break;
  }
  if (!r?.summary || !zhArticle(r)) return failed();
  delete cache.fail[it.id];
  cache.items[it.id] = { title: String(isZh(r.title) ? r.title : titleOf(it)), summary: String(r.summary), body: String(r.body || ''), source: it.site_name || it.source || '', url: it.url, time: it.published_at };
}

async function main() {
  mkdirSync(DIR, { recursive: true });
  const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
  cache.scores ??= {};
  cache.zh ??= {};
  cache.fail ??= {};
  cache.items ??= {};
  cache.co ??= {};
  cache.ind ??= {};
  cache.ev ??= {};
  cache.profiles ??= {};
  for (const [id, v] of Object.entries(cache.items)) if (!zhArticle(v)) delete cache.items[id]; // 没译成中文的丢掉，48 小时内的会重写
  const feed = await collectNews();
  for (const f of feed.failed) console.warn(`新闻源拉取失败：${f}`);
  const texts = new Map(feed.items.map((it) => [it.id, it.text]));
  for (const it of feed.items) delete it.text;
  // 12-17：上一次的条目在 7 天窗口内继续保留。IT之家这类 RSS 只列最新几十条，不累积的话滚出去就从站上消失了
  feed.items = mergeFeed(feed.items, existsSync(`${DIR}/feed.json`) ? JSON.parse(readFileSync(`${DIR}/feed.json`, 'utf8')).items : [], feed.window_hours * 3600e3);
  feed.items = feed.items.filter(keep);
  for (const it of feed.items) if (it.site_id === 'gh-hot' && cache.scores[it.id] > 5) cache.scores[it.id] = 5;
  const recent = feed.items.filter((it) => Date.now() - Date.parse(it.published_at) < RECENT_MS);

  // 1. 新条目分批打分，顺带译中文标题、找出提到的公司（12-17 加公司；没有 co 的旧条目重打一次补上）
  const todo = recent.filter((it) => !Object.hasOwn(cache.scores, it.id) || !Object.hasOwn(cache.co, it.id));
  for (let i = 0; i < todo.length && !llmDown; i += 100) {
    const batch = todo.slice(i, i + 100);
    const r = parseJson((await ask(SCORE_PROMPT + batch.map((it, n) => `${n + 1}. [${it.site_name}] ${it.title}`).join('\n'))) || '');
    if (r)
      batch.forEach((it, n) => {
        const [s, zh, co, ind] = scoreOf(r[n + 1]);
        cache.scores[it.id] = it.site_id === 'gh-hot' ? Math.min(5, s) : s; // 热门项目多半不是新闻，不上头版
        if (zh) cache.zh[it.id] = zh;
        cache.co[it.id] = co;
        if (ind) cache.ind[it.id] = ind;
      });
  }
  for (const it of feed.items) if (cache.zh[it.id]) it.title_zh = cache.zh[it.id];

  // 1.5 反复出现的公司建档，写 companies.json（站点据此把新公司自动加进公司表）
  const count = {};
  for (const it of feed.items) for (const c of cache.co[it.id] || []) count[c] = (count[c] || 0) + 1;
  const fresh = Object.keys(count).filter((c) => count[c] >= CO_MIN && !Object.hasOwn(cache.profiles, c));
  for (let i = 0; i < fresh.length && !llmDown; i += 50) {
    const batch = fresh.slice(i, i + 50);
    const r = parseJson((await ask(companyPrompt(batch), WRITE_MODEL)) || '');
    if (r) for (const c of batch) cache.profiles[c] = profileOf(r[c]);
  }

  // 2. 每条都抓原文写导读 + 正文，分数高的先做，每天封顶
  const perDay = {};
  for (const it of Object.values(cache.items)) perDay[day(it.time)] = (perDay[day(it.time)] || 0) + 1;
  const hot = recent
    .filter((it) => !Object.hasOwn(cache.items, it.id) && !(cache.fail[it.id] >= TRIES))
    .sort((a, b) => (cache.scores[b.id] ?? 0) - (cache.scores[a.id] ?? 0))
    .filter((it) => (perDay[day(it.published_at)] = (perDay[day(it.published_at)] || 0) + 1) <= DAILY_MAX);
  for (let i = 0; i < hot.length && !llmDown; i += 10) await Promise.all(hot.slice(i, i + 10).map((it) => summarize(it, cache, texts.get(it.id))));

  // 3. 标出同一件事（用写好的中文标题，比打分时的译名准）。每轮都重归一次，上一轮失败或漏掉的能补上
  const evItems = recent.filter((it) => Object.hasOwn(cache.scores, it.id)).sort((a, b) => Date.parse(a.published_at) - Date.parse(b.published_at));
  if (evItems.length > 1) {
    const r = parseJson((await ask(eventPrompt(evItems.map((it) => { const v = cache.items[it.id]; return v ? `${v.title}｜${String(v.summary).slice(0, 90)}` : titleOf(it); })), WRITE_MODEL, 64000)) || ''); // 12-24 条目多了以后 16000 不够，回答被截断、归组整轮失效
    if (Array.isArray(r?.groups)) {
      const ev = eventsOf(r.groups, evItems, cache.ev);
      for (const it of evItems) delete cache.ev[it.id];
      Object.assign(cache.ev, ev);
      console.log(`归组 ${evItems.length} 条，${new Set(Object.values(ev)).size} 件事有多家报道`);
    } else console.warn('归组失败，沿用上一轮');
  }

  // 出了 7 天窗口的文章连正文、分数搬进 archive/<日期>.json 长期保留（12-20），cache.json 只留窗口里的，免得越涨越大。
  // 源拉失败也照常清：mergeFeed 会留住窗口里的旧条目，不会误搬
  if (feed.items.length) {
    const live = new Set(feed.items.map((it) => it.id));
    mkdirSync(`${DIR}/archive`, { recursive: true });
    for (const [d, items] of Object.entries(takeExpired(cache, live))) {
      const f = `${DIR}/archive/${d}.json`;
      writeFileSync(f, `${JSON.stringify({ ...(existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}), ...items }, null, 1)}\n`);
    }
    for (const k of ['scores', 'zh', 'fail', 'co', 'ind', 'ev']) for (const id of Object.keys(cache[k])) if (!live.has(id)) delete cache[k][id];
  }

  const json = (o) => `${JSON.stringify(o, null, 1)}\n`;
  writeFileSync(CACHE, json(cache));
  writeFileSync(`${DIR}/feed.json`, json(feed));
  const companies = Object.entries(cache.profiles)
    .filter(([c, p]) => p && count[c])
    .map(([name, p]) => ({ name, ...p, mentions_7d: count[name] }))
    .sort((a, b) => b.mentions_7d - a.mentions_7d);
  writeFileSync(`${DIR}/companies.json`, json({ updated_at: feed.generated_at, min_mentions: CO_MIN, count: companies.length, items: companies }));
  const scored = feed.items
    .filter((it) => Object.hasOwn(cache.scores, it.id))
    .map((it) => ({ id: it.id, title: titleOf(it), source: it.site_name, source_url: it.url, published_at: it.published_at, score: cache.scores[it.id] }))
    .sort((a, b) => b.score - a.score || b.published_at.localeCompare(a.published_at));
  writeFileSync(`${DIR}/scores.json`, json({ updated_at: feed.generated_at, scale: '0-10，8 分以上值得读', method: 'news/METHOD.md', count: scored.length, items: scored }));
  writeFileSync(
    `${DIR}/METHOD.md`,
    `# AI 新闻价值评分方法\n\n每 2 小时，从厂商官网 RSS 和新闻页、DeepSeek 官方公告、各家 Hugging Face 账号、GitHub Release、科技媒体 AI 栏目（量子位、IT之家、TechCrunch、The Verge 等）、国际媒体（BBC、CNBC、heise、ITmedia、AI Times 等）、游戏 / 金融 / 教育 / 医疗 / 法律 / 营销等行业媒体、Hacker News 抓近 7 天的 AI 新闻（源清单见 [pipeline/sources.mjs](../pipeline/sources.mjs)），把标题分批交给大模型，按下面的标准打 0～10 分，顺带译成中文标题。每条都会抓原文，写一句话导读和完整的中文正文（用自己的话重写，不照抄原文）。\n\n颜色参考：4 分及以下红色，往上渐变到 8 分黄色、10 分绿色；8 分标“有价值”，9 分“推荐”，10 分“强烈推荐”。\n\n## 文件\n\n- \`feed.json\`：近 7 天抓到的全部新闻（标题、中文标题、来源、链接、时间）\n- \`scores.json\`：已打分的新闻，按分数排\n- \`archive/<日期>.json\`：满 7 天的文章，按北京日期一天一个文件，长期保留\n- \`cache.json\`：流水线状态（分数、中文标题、摘要），下次运行接着用\n\n## 评分提示词原文\n\n\`\`\`\n${SCORE_PROMPT.trim()}\n\`\`\`\n`,
  );
  if (!llmDown) await runBlog({ dir: DIR, ask, fetchText, htmlToText, parseJson, cheap: WRITE_MODEL }).catch((e) => console.warn(`博客精读失败：${e.message}`)); // 新闻都存好了再做，失败不影响
  console.log(`新闻 ${feed.items.length} 条，已打分 ${scored.length} 条，摘要累计 ${Object.keys(cache.items).length} 条${llmDown ? '（模型不可用，本次没打分）' : ''}`);
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
