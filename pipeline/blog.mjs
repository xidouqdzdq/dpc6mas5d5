// 科技博客精读：名人博客的订阅源 → 便宜模型给文章打分 → 分高的用好模型写成中文精读 → 再对照原文核一遍 → news/blog.json
// 不是翻译：用自己的话讲清观点和论证，写明作者、链接原文。news.mjs 每轮最后调用；这里出错不影响新闻
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseFeed } from './sources.mjs';

export const BLOG_MODEL = process.env.BLOG_MODEL || 'claude-opus-5-6';
const RULES = 2, DAILY = 3, MIN = 7, FRESH = 5 * 864e5, FIRST = 14 * 864e5, UA = 'Mozilla/5.0 (compatible; news-bot/0.1)'; // 每天最多 3 篇，7 分以上才写；宁缺毋滥
// [id, 作者, 订阅源, 博客名, 首页, 一句话介绍]。只放个人写的，机构报告不放；明确不许转载的（Martin Fowler）、整站收费的不放
export const AUTHORS = [
  ['mollick', 'Ethan Mollick', 'https://www.oneusefulthing.org/feed', 'One Useful Thing', 'https://www.oneusefulthing.org/', '沃顿商学院教授，教创业、研究创业，常年写普通人怎么把 AI 用进工作和课堂。'],
  ['altman', 'Sam Altman', 'https://blog.samaltman.com/posts.atom', '个人博客', 'https://blog.samaltman.com/', 'OpenAI 联合创始人。'],
  ['karpathy', 'Andrej Karpathy', 'https://karpathy.bearblog.dev/feed/', '个人博客', 'https://karpathy.bearblog.dev/', 'OpenAI 创始成员，做过特斯拉 AI 总监，很多人的 AI 启蒙老师。'],
  ['willison', 'Simon Willison', 'https://simonwillison.net/atom/entries/', '个人博客', 'https://simonwillison.net/', '网站框架 Django 的联合创始人，每出一个新模型都亲手试。'],
  ['raschka', 'Sebastian Raschka', 'https://magazine.sebastianraschka.com/feed', 'Ahead of AI', 'https://magazine.sebastianraschka.com/', '《从零构建大模型》作者，擅长把模型原理讲明白。'],
  ['lambert', 'Nathan Lambert', 'https://www.interconnects.ai/feed', 'Interconnects', 'https://www.interconnects.ai/', '研究开源大模型和训练方法。'],
  ['weng', 'Lilian Weng', 'https://lilianweng.github.io/index.xml', "Lil'Log", 'https://lilianweng.github.io/', '做过 OpenAI 的研究负责人，写的综述常被当教材。'],
  ['huyen', 'Chip Huyen', 'https://huyenchip.com/feed.xml', '个人博客', 'https://huyenchip.com/', '《AI Engineering》作者，写怎么把 AI 做成产品。'],
  ['yan', 'Eugene Yan', 'https://eugeneyan.com/rss/', '个人博客', 'https://eugeneyan.com/', '机器学习工程师，写大模型落地的经验。'],
  ['hamel', 'Hamel Husain', 'https://hamel.dev/index.xml', '个人博客', 'https://hamel.dev/', '机器学习工程师，专教人怎么评测 AI 产品。'],
  ['goedecke', 'Sean Goedecke', 'https://www.seangoedecke.com/rss.xml', '个人博客', 'https://www.seangoedecke.com/', '软件工程师，写 AI 时代程序员怎么干活。'],
  ['ronacher', 'Armin Ronacher', 'https://lucumr.pocoo.org/feed.atom', '个人博客', 'https://lucumr.pocoo.org/', '网站框架 Flask 的作者。'],
  ['antirez', 'antirez', 'http://antirez.com/rss', '个人博客', 'http://antirez.com/', '数据库 Redis 的作者，本名 Salvatore Sanfilippo。'],
  ['yegge', 'Steve Yegge', 'https://steve-yegge.medium.com/feed', '个人博客', 'https://steve-yegge.medium.com/', '老牌程序员，在谷歌和亚马逊都干过，文风泼辣。'],
  ['litt', 'Geoffrey Litt', 'https://www.geoffreylitt.com/feed.xml', '个人博客', 'https://www.geoffreylitt.com/', '研究人人都能改的软件。'],
  ['alammar', 'Jay Alammar', 'https://newsletter.languagemodels.co/feed', 'Language Models & Co.', 'https://newsletter.languagemodels.co/', '用图讲懂大模型的人。'],
  ['dettmers', 'Tim Dettmers', 'https://timdettmers.com/feed/', '个人博客', 'https://timdettmers.com/', '研究怎么让大模型在便宜显卡上跑。'],
  ['orosz', 'Gergely Orosz', 'https://newsletter.pragmaticengineer.com/feed', 'The Pragmatic Engineer', 'https://newsletter.pragmaticengineer.com/', '做过 Uber 工程经理，写科技公司内部怎么运转。'],
  ['evans', 'Benedict Evans', 'https://www.ben-evans.com/benedictevans?format=rss', '个人博客', 'https://www.ben-evans.com/', '科技行业分析师，看大趋势。'],
  ['marcus', 'Gary Marcus', 'https://garymarcus.substack.com/feed', 'Marcus on AI', 'https://garymarcus.substack.com/', '认知科学家，最有名的 AI 泼冷水的人。'],
  ['zvi', 'Zvi Mowshowitz', 'https://thezvi.substack.com/feed', "Don't Worry About the Vase", 'https://thezvi.substack.com/', '每周把 AI 圈的事从头捋一遍的写作者。'],
  ['normal', 'Arvind Narayanan 和 Sayash Kapoor', 'https://www.normaltech.ai/feed', 'AI as Normal Technology', 'https://www.normaltech.ai/', '普林斯顿的计算机学者，《AI Snake Oil》作者。'],
];

const SCORE = (a, t, text, n) => `给一篇英文科技博客打 0-10 分，决定要不要介绍给中文读者。读者多数是用 AI 干活的普通人和程序员，想看名家的真见解：AI 怎么用、工作怎么变、行业往哪走。
看文章本身，不看作者名气：
- 9-10：有原创见解，证据扎实或是亲手做过，读完会改变看法
- 7-8：讲得深、有具体经历或数据，换个场合也用得上
- 5-6：讲清楚了但不新鲜，或只有很窄的人用得上
- 最多 6：只有圈内人才关心的，比如 AI 安全评估的细节、模型训练和芯片的技术细节、投资和供应链、某个小工具的更新
- 0-4：公告、周报、链接合集、播客文字稿、课程和付费推销、个人近况、只有开头几段的收费文章
以政治、选举、国家对抗、政策争论为主的，一律 0 分；和 AI、软件、芯片、互联网无关的，一律 0 分。
只输出 JSON：{"score":数字}

作者：${a}
标题：${t}
全文长度：${n} 字符
内容（可能截断）：
${text}`;

const WRITE = (a, t, text, links, recent) => `你是中文科技编辑。把下面这篇英文博客写成一篇“中文精读”，让没读过原文的人几分钟看懂作者说了什么、凭什么这么说、对自己有什么用。

怎么写：
- 用你自己的话重新讲，不要逐句翻译，不要照着原文段落顺序复述，也不要直接引用原句。可以重新组织，把最有意思的放前面。
- 大白话，短句。专有名词第一次出现时用几个字说明是什么；产品名、型号、人名保留原文。不用感叹号，不写“值得注意的是”“总而言之”“不是……而是……”这类套话。
- 作者的观点要写明是作者的看法（用“他”“她”“作者”都行，不确定性别就用姓名或“作者”），不加你自己的评价和推测。
- 事实和数字必须都来自原文，不确定就不写。作者自己承认的局限、反面证据要写进去。
- 写给普通读者：能举原文里的具体例子就不讲抽象道理。只挑最有意思的三四点讲透，不求面面俱到；读者看不懂又不影响理解的术语、机构名、型号，省掉。
- 中文和英文、数字之间空一格。

最近已经写过下面这些。如果这篇讲的是其中某一篇的同一件事，只输出 {"dup":true}：
${recent.map((p) => `- ${p.title}（${p.src}）`).join('\n') || '- 无'}

输出一个 JSON 对象，不要别的文字：
{"title":"中文标题，8-24 字，说出最有意思的那一点，不是直译","lead":"导读，80-150 字，说清谁（写作者的名字，不写“作者”）、讲了什么、结论","body":"正文，700-1200 字，用“## 小标题”分 3-5 节，段落之间空一行；要列点时每行以“- ”开头","chart":null,"list":null,"tries":[]}

下面三项只在原文真有合适内容时才填，没有就保持 null 或 []，不要硬凑：
- chart：原文有一组百分比、画成横条更好懂时填。{"t":"图的标题","bars":[["这一条的名字",[[数字,"几个字的说明"],[数字,"说明"]]]],"n":"一句话说明数据怎么来的"}。1-5 条，每条 1-3 段，数字照抄原文，同一条加起来不超过 100，相同含义的段用同样的说明
- list：原文有 3-6 个并列的例子、项目或做法，每个都能拆成“两面”时填。{"t":"清单标题","k":["左边叫什么，2-4字","右边叫什么，2-4字"],"rows":[["名字","时间或花费等小注，可空","左边内容","右边内容"]]}。填了 list，正文就不要再重复这些
- tries：从下面的链接里挑最多 3 个读者能亲手打开用的（在线演示、小工具、开源项目），不要文章、视频、社交媒体、卖东西的。[[链接编号,"中文名字","几个字说能干什么"]]

作者：${a}
标题：${t}
文中的链接：
${links.map(([x], i) => `${i + 1}. ${x}`).join('\n') || '无'}

原文：
${text}`;

const CHECK = (text, draft) => `下面是一篇英文原文，和根据它写的中文稿（JSON）。逐句核对中文稿：数字、单位换算、谁做了什么、因果和结论，和原文对不上的，或原文没有的，都要改；另外，直接照抄或逐字翻译原文整句的，换成自己的说法。没问题的不要动，不要改文风。
只输出 JSON：{"fix":[["中文稿里的原句（逐字照抄，能唯一找到）","改成什么（要删掉就给空字符串）"]]}，没有要改的就 {"fix":[]}

原文：
${text}

中文稿：
${draft}`;

const bj = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
export const slugOf = (author, url) => `${author}-${(new URL(url).pathname.replace(/\/+$/, '').split('/').pop() || 'post').toLowerCase().replace(/\.\w+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70)}`;

// 订阅源里的正文链接：给“亲手试试”挑；社交、视频、订阅按钮、本站的不要
export function linksOf(html, host) {
  const out = [], seen = new Set();
  for (const [, u, x] of html.matchAll(/<a\b[^>]*\bhref=["'](https:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const t = x.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(), url = u.replace(/&amp;/g, '&');
    let h; try { h = new URL(url).hostname; } catch { continue; }
    if (!t || h === host || seen.has(url) || /(^|\.)(x|twitter|youtube|youtu|substack|facebook|linkedin|amazon|substackcdn|bsky|reddit|arxiv)\.(com|be|app|org)$/.test(h)) continue;
    seen.add(url); out.push([`${t.slice(0, 80)}（${h}）`, url]);
  }
  return out.slice(0, 40);
}

// 模型写的东西要上页面：不合格整篇不要；图和清单不合格只丢掉那一块。图里的数字必须在原文里找得到
const sp = (v) => v.replace(/([\u4e00-\u9fff])(?=[A-Za-z0-9])/g, '$1 ').replace(/([A-Za-z0-9%])(?=[\u4e00-\u9fff])/g, '$1 '); // 中英文之间空一格
export function cleanPost(r, text, links = []) {
  const s = (v, a, b) => (typeof v === 'string' && v.trim().length >= a && v.trim().length <= b ? sp(v.trim().replace(/\*\*/g, '')) : null);
  const zh = (v) => v && (v.match(/[\u4e00-\u9fff]/g) || []).length / v.length > 0.4;
  const title = s(r?.title, 4, 40), lead = s(r?.lead, 40, 320), body = s(r?.body, 500, 4000);
  if (![title, lead, body].every(zh) || !/^## /m.test(body) || /https?:\/\/|<\/?[a-z]/i.test(title + lead + body)) return null;
  const src = text.replace(/(\d),(?=\d{3})/g, '$1'), has = (n) => new RegExp(`(?<![\\d.])${String(n).replace('.', '\\.')}(?![\\d]|\\.\\d)`).test(src);
  let chart = null, list = null;
  const c = r.chart, bars = Array.isArray(c?.bars) ? c.bars : [];
  if (s(c?.t, 2, 40) && bars.length && bars.length <= 5 && bars.every((b) => s(b?.[0], 1, 16) && Array.isArray(b[1]) && b[1].length && b[1].length <= 3 && b[1].every(([n, x]) => typeof n === 'number' && n > 0 && has(n) && s(x, 1, 14)) && b[1].reduce((a, [n]) => a + n, 0) <= 100.5))
    chart = { t: sp(c.t.trim()), bars: bars.map(([x, p]) => [sp(x.trim()), p.map(([n, y]) => [n, sp(y.trim())])]), n: s(c.n, 4, 200) || '' };
  const l = r.list, rows = Array.isArray(l?.rows) ? l.rows : [];
  if (s(l?.t, 2, 40) && [0, 1].every((i) => s(l.k?.[i], 1, 6)) && rows.length >= 3 && rows.length <= 6 && rows.every((x) => s(x?.[0], 1, 24) && s(x[2], 2, 120) && s(x[3], 2, 160)))
    list = { t: sp(l.t.trim()), k: l.k.slice(0, 2), rows: rows.map((x) => [x[0], x[1], x[2], x[3]].map((v) => (typeof v === 'string' ? sp(v.trim()) : ''))) };
  const tries = (Array.isArray(r.tries) ? r.tries : []).filter((x) => links[x?.[0] - 1] && s(x[1], 1, 24)).slice(0, 3).map(([n, a, b]) => [a.trim(), links[n - 1][1], s(b, 1, 30) || '']);
  return { title, lead, body, chart, list, tries };
}
// 核实结果只做“找到就换”，找不到或不唯一的跳过
export function applyFix(post, fix) {
  let j = JSON.stringify(post), n = 0;
  for (const f of Array.isArray(fix) ? fix : []) {
    if (!Array.isArray(f) || typeof f[0] !== 'string' || typeof f[1] !== 'string' || f[0].length < 4) continue;
    const a = JSON.stringify(f[0]).slice(1, -1), b = JSON.stringify(f[1]).slice(1, -1), parts = j.split(a);
    if (parts.length === 2) { j = parts.join(b); n++; }
  }
  return [JSON.parse(j), n];
}

// 今天还能写哪几篇：分够、没写过、没失败太多次，同一作者三天内只写一篇
export function pick(cands, db, now) {
  const today = db.posts.filter((p) => bj(p.at) === bj(now)), who = new Set(db.posts.filter((p) => now - Date.parse(p.at) < 3 * 864e5).map((p) => p.author)), out = [];
  for (const c of [...cands].sort((a, b) => b.score - a.score || Date.parse(b.time) - Date.parse(a.time))) {
    if (today.length + out.length >= DAILY) break;
    if (c.score < MIN || (db.seen[c.id]?.f || 0) >= 2 || db.posts.some((p) => p.id === c.id) || who.has(c.a[0])) continue;
    who.add(c.a[0]); out.push(c);
  }
  return out;
}

// 时政不碰：标题沾上的连打分都不打
export const POLITICS = /\b(war|wars|taiwan|xi jinping|xinjiang|tibet|hong kong|trump|biden|congress|senate|election|elections|military|pentagon|attorneys? general)\b/i;
const LIMIT = 9 * 60e3; // 最多占 9 分钟，超时下轮接着做，不拖住新闻
export async function runBlog({ dir, ask, fetchText, htmlToText, parseJson, cheap, now = Date.now() }) {
  const F = `${dir}/blog.json`, old = existsSync(F) ? JSON.parse(readFileSync(F, 'utf8')) : {};
  // 打分规则大改时把 RULES 加一：旧分数作废重打，人工定稿的首发文章保留
  const first = JSON.parse(readFileSync(new URL('./blog-first.json', import.meta.url), 'utf8')), db = old.rules === RULES ? old : { rules: RULES, seen: { [first.id]: { s: first.score, t: first.published_at } }, posts: [first] };
  const t0 = Date.now(), late = () => Date.now() - t0 > LIMIT;
  const span = db.posts.length < 5 ? FIRST : FRESH, cands = [];
  await Promise.all(AUTHORS.map(async (a) => {
    try {
      const r = await fetch(a[2], { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const xml = await r.text(), raw = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]);
      parseFeed(xml).forEach((it, i) => {
        const age = now - Date.parse(it.time);
        if (!it.title || POLITICS.test(it.title) || !/^https?:\/\//.test(it.url) || !(age > -6e5 && age < span)) return;
        const id = slugOf(a[0], it.url), body = /<(content:encoded|content)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(raw[i])?.[2] || '';
        const html = /<!\[CDATA\[/.test(body) ? body.replace(/<!\[CDATA\[|\]\]>/g, '') : body.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
        cands.push({ id, a, title: it.title, url: it.url.replace(/\?source=rss.*$/, ''), time: it.time, html });
      });
    } catch (e) { console.warn(`博客拉取失败：${a[1]}：${e.message}`); }
  }));
  const textOf = async (c) => { c.text ??= htmlToText(c.html); if (c.text.length < 2500) { const p = await fetchText(c.url); if (p.length > c.text.length) c.text = p; } return c.text.slice(0, 60000); };
  // 1. 没打过分的先打分
  const todo = cands.filter((x) => !db.seen[x.id]);
  await Promise.all(Array.from({ length: 5 }, async () => { for (let c; !late() && (c = todo.shift()); ) {
    const t = await textOf(c);
    if (t.length < 2500) { db.seen[c.id] = { s: 0, t: c.time }; continue; } // 太短的不成文章
    const r = await ask(SCORE(c.a[1], c.title, t.slice(0, 9000), t.length), cheap);
    if (r === null) break; // 模型不可用，下轮再来
    const s = Number(parseJson(r)?.score);
    db.seen[c.id] = { s: Number.isFinite(s) ? s : 0, t: c.time };
  } }));
  // 2. 挑、写、核
  const pool = cands.filter((x) => db.seen[x.id]).map((x) => Object.assign(x, { score: db.seen[x.id].s })), tried = new Set();
  for (let c; !late() && (c = pick(pool.filter((x) => !tried.has(x.id)), db, now)[0]); ) {
    tried.add(c.id);
    const text = await textOf(c), links = linksOf(c.html, new URL(c.url).hostname);
    const out = await ask(WRITE(c.a[1], c.title, text, links, db.posts.slice(0, 15)), BLOG_MODEL, 16000, 'medium');
    if (out === null) break;
    const draft = parseJson(out);
    if (draft?.dup) { db.seen[c.id].f = 9; console.log(`精读跳过，和写过的是同一件事：${c.title}`); continue; }
    let post = cleanPost(draft, text, links), n = 0;
    if (post) {
      const chk = await ask(CHECK(text, JSON.stringify({ title: post.title, lead: post.lead, body: post.body, chart: post.chart, list: post.list })), BLOG_MODEL, 8000, 'medium');
      const fix = chk ? parseJson(chk)?.fix : null;
      if (!Array.isArray(fix)) post = null; // 没核成的不发
      else { [post, n] = applyFix(post, fix); post = cleanPost({ ...post, tries: [] }, text) && { ...cleanPost({ ...post, tries: [] }, text), tries: post.tries }; }
    }
    if (!post) { db.seen[c.id].f = (db.seen[c.id].f || 0) + 1; console.warn(`精读没写成：${c.title}`); continue; }
    db.posts.unshift({ id: c.id, author: c.a[0], src: c.title, url: c.url, published_at: c.time, at: new Date(now).toISOString(), score: c.score, ...post });
    console.log(`精读：${post.title}（${c.a[1]}，${c.score} 分，核实改了 ${n} 处）`);
  }
  for (const [id, v] of Object.entries(db.seen)) if (now - Date.parse(v.t) > 60 * 864e5) delete db.seen[id];
  db.updated_at = new Date(now).toISOString();
  db.authors = Object.fromEntries(AUTHORS.map(([id, name, , blog, home, bio]) => [id, { name, blog, home, bio }]));
  writeFileSync(F, `${JSON.stringify(db, null, 1)}\n`);
}
