// 自建新闻采集：只抓官方源（12-11 用户定：不用第三方聚合接口），输出和旧上游 latest-7d.json 同形的 { generated_at, items }
// 加源 = 在 SOURCES 加一行；没有 RSS 的（Meta、智谱、Kimi、字节官网）以后再抓列表页
import { createHash } from 'node:crypto';

const UA = 'Mozilla/5.0 (compatible; news-bot/0.1)';
const WINDOW_MS = 7 * 864e5;

// [site_id, 显示名, 地址, 类型]
export const SOURCES = [
  ['openai', 'OpenAI', 'https://openai.com/news/rss.xml', 'rss'],
  ['deepmind', 'Google DeepMind', 'https://deepmind.google/blog/rss.xml', 'rss'],
  ['google-ai', 'Google AI', 'https://blog.google/technology/ai/rss/', 'rss'],
  ['huggingface', 'Hugging Face', 'https://huggingface.co/blog/feed.xml', 'rss'],
  ['nvidia', 'NVIDIA', 'https://blogs.nvidia.com/feed/', 'rss'],
  ['mistral', 'Mistral AI', 'https://mistral.ai/rss.xml', 'rss'],
  ['qwen', '通义千问', 'https://qwen.ai/research/rss', 'rss'],
  ['deepseek', 'DeepSeek', 'https://api-docs.deepseek.com/sitemap.xml', 'deepseek'],
  ['anthropic', 'Anthropic', 'https://www.anthropic.com/news', 'anthropic'],
  ['msr', 'Microsoft Research', 'https://www.microsoft.com/en-us/research/feed/', 'rss'],
  // 12-17 加科技媒体（用户嫌资讯单一）：AI 专栏的 RSS 全收；综合科技站（rss-ai）只留标题和 AI 相关的
  ['qbitai', '量子位', 'https://www.qbitai.com/feed', 'rss'],
  ['ithome', 'IT之家', 'https://www.ithome.com/rss/', 'rss-ai'],
  ['ifanr', '爱范儿', 'https://www.ifanr.com/feed', 'rss-ai'],
  ['leiphone', '雷峰网', 'https://www.leiphone.com/feed', 'rss-ai'],
  ['sspai', '少数派', 'https://sspai.com/feed', 'rss-ai'],
  ['techcrunch', 'TechCrunch', 'https://techcrunch.com/category/artificial-intelligence/feed/', 'rss'],
  ['verge', 'The Verge', 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', 'rss'],
  ['wired', 'Wired', 'https://www.wired.com/feed/tag/ai/latest/rss', 'rss-ai'],
  ['ars', 'Ars Technica', 'https://arstechnica.com/ai/feed/', 'rss'],
  ['mittr', 'MIT Technology Review', 'https://www.technologyreview.com/topic/artificial-intelligence/feed', 'rss'],
  ['simonw', 'Simon Willison', 'https://simonwillison.net/atom/everything/', 'rss-ai'],
  // 12-18 用户：别只看 IT之家，多些全球英文源（流水线会译成中文）
  ['decoder', 'The Decoder', 'https://the-decoder.com/feed/', 'rss'],
  // 12-20 加国际媒体（用户要全球新闻，译成中文重写）：英、欧、日、韩、印、新加坡 + 综合大媒体。只收能正常抓到正文的；拒绝抓取的（卫报、Axios、纽约时报、MarkTechPost 等返回 403）不加
  ['bbc', 'BBC', 'https://feeds.bbci.co.uk/news/technology/rss.xml', 'rss-ai'],
  ['tnw', 'The Next Web', 'https://thenextweb.com/feed', 'rss-ai'],
  ['techeu', 'Tech.eu', 'https://tech.eu/feed/', 'rss-ai'],
  ['heise', 'heise', 'https://www.heise.de/thema/Kuenstliche-Intelligenz.xml', 'rss-ai'],
  ['france24', 'France 24', 'https://www.france24.com/en/business-tech/rss', 'rss-ai'],
  ['dw', 'DW', 'https://rss.dw.com/rdf/rss-en-all', 'rss-ai'],
  ['itmedia', 'ITmedia', 'https://rss.itmedia.co.jp/rss/2.0/aiplus.xml', 'rss-ai'],
  ['aitimes-kr', 'AI Times', 'https://www.aitimes.com/rss/allArticle.xml', 'rss-ai', '+09:00'],
  ['koreaherald', 'Korea Herald', 'https://www.koreaherald.com/rss/newsAll', 'rss-ai'],
  ['aim', 'Analytics India Magazine', 'https://analyticsindiamag.com/feed/', 'rss-ai'],
  ['ettech', 'Economic Times', 'https://economictimes.indiatimes.com/tech/rssfeeds/13357270.cms', 'rss-ai'],
  ['cna', 'CNA', 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6936', 'rss-ai'],
  ['restofworld', 'Rest of World', 'https://restofworld.org/feed/latest/', 'rss-ai'],
  ['cnbc', 'CNBC', 'https://www.cnbc.com/id/19854910/device/rss/rss.html', 'rss-ai'],
  ['fortune', 'Fortune', 'https://fortune.com/feed/', 'rss-ai'],
  ['semafor', 'Semafor', 'https://www.semafor.com/rss.xml', 'rss-ai'],
  ['siliconangle', 'SiliconANGLE', 'https://siliconangle.com/category/ai/feed/', 'rss-ai'],
  ['zdnet', 'ZDNet', 'https://www.zdnet.com/topic/artificial-intelligence/rss.xml', 'rss-ai'],
  ['engadget', 'Engadget', 'https://www.engadget.com/rss.xml', 'rss-ai'],
  ['tomshardware', "Tom's Hardware", 'https://www.tomshardware.com/feeds/all', 'rss-ai'],
  ['404media', '404 Media', 'https://www.404media.co/rss/', 'rss-ai'],
  ['bleeping', 'BleepingComputer', 'https://www.bleepingcomputer.com/feed/', 'rss-ai'],
  ['ieee', 'IEEE Spectrum', 'https://spectrum.ieee.org/feeds/topic/artificial-intelligence.rss', 'rss-ai'],
  ['google-research', 'Google Research', 'https://research.google/blog/rss/', 'rss'],
  ['import-ai', 'Import AI', 'https://jack-clark.net/feed/', 'rss'],
  ['nature', 'Nature', 'https://www.nature.com/nature.rss', 'rss-ai'],
  // 12-20 加行业媒体（用户要按“我是做哪行的”看新闻）：都是行业站，只留标题和 AI 相关的
  ['gamesindustry', 'GamesIndustry', 'https://www.gamesindustry.biz/feed', 'rss-ai'],
  ['pcgamer', 'PC Gamer', 'https://www.pcgamer.com/rss/', 'rss-ai'],
  ['wallstreetcn', '华尔街见闻', 'https://dedicated.wallstreetcn.com/rss.xml', 'rss-ai'],
  ['pymnts', 'PYMNTS', 'https://www.pymnts.com/category/artificial-intelligence-2/feed/', 'rss-ai'],
  ['edsurge', 'EdSurge', 'https://www.edsurge.com/articles_rss', 'rss-ai'],
  ['eschool', 'eSchool News', 'https://www.eschoolnews.com/feed/', 'rss-ai'],
  ['campustech', 'Campus Technology', 'https://campustechnology.com/rss-feeds/all-articles.aspx', 'rss-ai'],
  ['medcity', 'MedCity News', 'https://medcitynews.com/feed/', 'rss-ai'],
  ['gen', 'Genetic Engineering & Biotechnology News', 'https://www.genengnews.com/feed/', 'rss-ai'],
  ['artlawyer', 'Artificial Lawyer', 'https://www.artificiallawyer.com/feed/', 'rss-ai'],
  ['lawsites', 'LawSites', 'https://www.lawnext.com/feed', 'rss-ai'],
  ['digiday', 'Digiday', 'https://digiday.com/feed/', 'rss-ai'],
  ['martech', 'MarTech', 'https://martech.org/feed/', 'rss-ai'],
  ['marketingdive', 'Marketing Dive', 'https://www.marketingdive.com/feeds/news/', 'rss-ai'],
  ['hrdive', 'HR Dive', 'https://www.hrdive.com/feeds/news/', 'rss-ai'],
  ['computerworld', 'Computerworld', 'https://www.computerworld.com/feed/', 'rss-ai'],
  ['defensescoop', 'DefenseScoop', 'https://defensescoop.com/feed/', 'rss-ai'],
  ['breakingdefense', 'Breaking Defense', 'https://breakingdefense.com/feed/', 'rss-ai'],
  ['nofilmschool', 'No Film School', 'https://nofilmschool.com/rss.xml', 'rss-ai'],
  ['variety', 'Variety', 'https://variety.com/feed/', 'rss-ai'],
  ['mbw', 'Music Business Worldwide', 'https://www.musicbusinessworldwide.com/feed/', 'rss-ai'],
  // 12-24 再加一批国内外科技媒体，都直接读原站
  ['aiera', '新智元', 'https://aiera.com.cn/wp-json/wp/v2/posts?per_page=30&_fields=link,date_gmt,title,content', 'wp'],
  ['huxiu', '虎嗅', 'https://rss.huxiu.com/', 'rss-ai'],
  ['infoq-cn', 'InfoQ', 'https://www.infoq.cn/feed.xml', 'rss-ai', '!+08:00'], // 标着 GMT，其实是北京时间
  ['tmtpost', '钛媒体', 'https://www.tmtpost.com/rss.xml', 'rss-ai'],
  ['36kr', '36氪', 'https://www.36kr.com/feed', 'rss-ai'], // 网页不让程序读，用订阅源自带的正文
  ['cnbeta', 'cnBeta', 'https://www.cnbeta.com.tw/backend.php', 'rss-ai'],
  ['techradar', 'TechRadar', 'https://www.techradar.com/feeds/articletype/news', 'rss-ai'],
  ['bi', 'Business Insider', 'https://feeds.businessinsider.com/custom/all', 'rss-ai'],
  ['mashable', 'Mashable', 'https://mashable.com/feeds/rss/tech', 'rss-ai'],
  ['techxplore', 'Tech Xplore', 'https://phys.org/rss-feed/technology-news/machine-learning-ai/', 'rss-ai'],
  ['9to5mac', '9to5Mac', 'https://9to5mac.com/feed/', 'rss-ai'],
  ['androidpolice', 'Android Police', 'https://www.androidpolice.com/feed/', 'rss-ai'],
  // 12-29 工程博客和研究机构
  ['vllm', 'vLLM', 'https://vllm.ai/blog/rss.xml', 'rss'],
  ['cloudflare-ai', 'Cloudflare', 'https://blog.cloudflare.com/tag/ai/rss/', 'rss'],
  ['github-ai', 'GitHub', 'https://github.blog/ai-and-ml/feed/', 'rss'],
  ['nvidia-dev', 'NVIDIA Developer', 'https://developer.nvidia.com/blog/feed/', 'rss-ai'],
  ['apple-ml', 'Apple', 'https://machinelearning.apple.com/rss.xml', 'rss'],
  ['bair', 'Berkeley AI Research', 'https://bair.berkeley.edu/blog/feed.xml', 'rss'],
  ['hf-papers', 'Hugging Face Papers', 'https://huggingface.co/api/daily_papers?limit=100', 'papers'],
  ['gh-hot', 'GitHub', 'https://github.com/trending?since=daily', 'trending'],
  // 国内厂商官网大多没 RSS、列表页是前端渲染；发新模型都会传 Hugging Face，用官方 Hub API 看各家账号的新仓库
  ...[
    ['deepseek-ai', 'DeepSeek'], ['Qwen', '通义千问'], ['zai-org', '智谱'], ['moonshotai', 'Kimi'], ['MiniMaxAI', 'MiniMax'],
    ['ByteDance-Seed', '字节 Seed'], ['tencent', '腾讯'], ['baidu', '百度文心'], ['XiaomiMiMo', '小米 MiMo'], ['stepfun-ai', '阶跃星辰'],
    ['inclusionAI', '蚂蚁百灵'], ['meituan-longcat', '美团 LongCat'],
  ].map(([org, name]) => [`hf-${org.toLowerCase()}`, name, `https://huggingface.co/api/models?author=${org}&sort=createdAt&direction=-1&limit=30`, 'hf']),
  ['gh-ollama', 'Ollama', 'https://github.com/ollama/ollama/releases.atom', 'release'],
  ['gh-vllm', 'vLLM', 'https://github.com/vllm-project/vllm/releases.atom', 'release'],
  ['gh-transformers', 'Transformers', 'https://github.com/huggingface/transformers/releases.atom', 'release'],
  ['gh-comfyui', 'ComfyUI', 'https://github.com/comfyanonymous/ComfyUI/releases.atom', 'release'],
  ['hn', 'Hacker News', 'https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=1000&numericFilters=points%3E60,created_at_i%3E', 'hn'],
];

// HN 什么都有，只留 AI 相关标题
const AI_RE = /\b(AI|A\.I\.|LLMs?|GPT[-\w.]*|ChatGPT|OpenAI|Anthropic|Claude|Gemini|DeepMind|Llama|Mistral|DeepSeek|Qwen|Grok|xAI|Copilot|Cursor|agents?|agentic|transformers?|diffusion|neural|machine learning|deep learning|inference|fine-?tun\w*|embeddings?|RAG|MCP|Hugging ?Face|Ollama|vLLM|Nvidia|GPU)\b/i;

// 综合科技媒体（IT之家、爱范儿等）的中文标题再加一组关键词
const AI_ZH_RE = /人工智能|大模型|模型|智能体|算力|机器人|具身|生成式|AIGC|英伟达|豆包|千问|通义|文心|混元|元宝|Kimi|智谱|月之暗面|DeepSeek|深度求索|MiniMax|阶跃|Sora|Midjourney|Copilot|ChatGPT|Gemini|Claude/i;
// 德、韩写法；综合媒体里的“自由球员 / 联邦探员 / 房产中介”也叫 agent，先去掉再判断
const AI_INTL_RE = /\bKI\b|\bKI-|Künstliche Intelligenz|인공지능|생성형|챗봇|人工知能/i;
const NOT_AGENT_RE = /\b(?:free|federal|ICE|FBI|DEA|CIA|border|patrol|customs|travel|estate|talent|secret service)[\s-]+agen(?:ts?|cy|cies)\b/gi;
export const isAI = (t) => {
  const s = t.replace(NOT_AGENT_RE, ' ');
  return AI_RE.test(s) || AI_ZH_RE.test(s) || AI_INTL_RE.test(s);
};

// 同一模型的量化、精度、草稿模型变体不单独成条
const HF_VARIANT_RE = /GGUF|AWQ|GPTQ|MLX|EXL2|[-_](BF16|FP16|FP8|FP4|NVFP4|MXFP\d|INT[48]|W\d+A\d+|\d+bit)\b|^eagle/i;

// 同一天、去掉参数量后同名的模型（WeMM-9B / WeMM-4B）算一次发布；返回 [第一个, 个数]
export function groupSizes(models) {
  const g = new Map();
  for (const m of models) {
    const k = `${(m.createdAt || '').slice(0, 10)} ${m.id.replace(/[-_]?\d+(\.\d+)?B(-A\d+(\.\d+)?B)?/gi, '')}`;
    g.has(k) ? g.get(k)[1]++ : g.set(k, [m, 1]);
  }
  return [...g.values()];
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
const tag = (xml, name) => {
  const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return m ? decode(m[1]).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '';
};
// 有的源只写 2026-12-24 17:50:00、不带时区，按 tz（来源表第 5 项，默认 UTC）算，不能靠运行机器的时区。
// tz 以 ! 开头 = 源里写的 GMT 是错的，换成这个时区
const iso = (s, tz = 'Z') => {
  if (tz[0] === '!') return iso(s.replace(/(?:GMT|UTC|Z|[+-]00:?00)$/i, tz.slice(1)), tz.slice(1));
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d)?)$/.exec(s);
  const t = Date.parse(m ? `${m[1]}T${m[2]}${tz}` : s);
  return Number.isNaN(t) ? '' : new Date(t).toISOString();
};

// RSS <item> 和 Atom <entry> 都认；Atom 的链接在 <link href>
export function parseFeed(xml, tz, min) {
  return [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map(([x]) => ({
    title: tag(x, 'title'),
    url: tag(x, 'link') || decode(/<link\b[^>]*\bhref=["']([^"']+)["']/i.exec(x)?.[1] || ''),
    time: iso(tag(x, 'pubDate') || tag(x, 'published') || tag(x, 'updated') || tag(x, 'dc:date'), tz),
    ...feedText([tag(x, 'content:encoded'), tag(x, 'content'), tag(x, 'description')], min),
  }));
}
// 订阅源自带长正文的留着：网页读不到正文时用它（写稿用完就丢，不写进 feed.json）
// 一般的源不到 600 字多半是简介，不留；给的就是全文的源（WordPress 接口、36氪快讯）短到 80 字也留
const FULL_MIN = 80, FULL_TEXT = new Set(['36kr']);
const feedText = (xs, min = 600) => { const t = decode(xs.reduce((a, b) => (b.length > a.length ? b : a))).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); return t.length >= min ? { text: t.slice(0, 20000) } : {}; };

// GitHub 每日热门：仓库名、简介、今天涨了多少星
const PAPER_UP = 40, TREND_UP = 200;
export const parseTrending = (html) => [...html.matchAll(/<article\b[\s\S]*?<\/article>/g)].map(([x]) => {
  const repo = /<h2[\s\S]*?href="\/([\w.-]+\/[\w.-]+)"/.exec(x)?.[1], desc = decode((/<p\b[^>]*>([\s\S]*?)<\/p>/.exec(x)?.[1] || '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
  return repo && { title: `GitHub 今日热门项目 ${repo}：${desc}`.slice(0, 200), url: `https://github.com/${repo}`, stars: Number((/([\d,]+)\s+stars today/.exec(x)?.[1] || '0').replace(/,/g, '')) };
}).filter(Boolean);

const idOf = (url) => createHash('sha1').update(url).digest('hex');

async function get(url) {
  // 连接断了再试一次；对方明确拒绝（HTTP 错误码）不重试
  for (let n = 0; ; n++) {
    let r;
    try {
      r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.text();
    } catch (e) {
      if (n) throw new Error(`${e.message} ${e.cause?.code || ''}`.trim());
      continue;
    }
    throw new Error(`HTTP ${r.status}`);
  }
}

export const inWindow = (time, now) => { const age = now - Date.parse(time); return age < WINDOW_MS && age > -10 * 60e3; };

export async function fetchSource([siteId, name, url, kind, tz], now = Date.now()) {
  let rows;
  if (kind === 'hn') {
    const hits = JSON.parse(await get(url + Math.floor((now - WINDOW_MS) / 1000))).hits || [];
    // 外链优先，Ask HN 之类没有外链的用讨论页
    rows = hits.map((h) => ({ title: h.title || '', url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, time: iso(h.created_at) })).filter((r) => AI_RE.test(r.title));
  } else if (kind === 'hf') {
    // shortcut: createdAt 是建仓时间，先建私有仓库、过很久才公开的会漏；要准就改抓模型卡 commit 记录
    rows = groupSizes(JSON.parse(await get(url)).filter((m) => !HF_VARIANT_RE.test(m.id.split('/')[1] || ''))).map(([m, n]) => ({
      title: `${name} 在 Hugging Face 开源 ${m.id.split('/')[1]}${n > 1 ? ` 等 ${n} 个尺寸` : ''}`,
      url: `https://huggingface.co/${m.id}`,
      time: iso(m.createdAt),
    }));
  } else if (kind === 'deepseek') {
    // 文档站 sitemap 里的 /news/newsYYMMDD/ 就是官方公告，日期在路径里；只抓窗口内的几页拿标题
    const locs = [...(await get(url)).matchAll(/<loc>(https:\/\/api-docs\.deepseek\.com\/news\/news(\d{2})(\d{2})(\d{2})\/?)<\/loc>/g)];
    const fresh = locs.map(([, u, y, m, d]) => ({ url: u, time: iso(`20${y}-${m}-${d}T00:00:00+08:00`) })).filter((r) => r.time && now - Date.parse(r.time) < WINDOW_MS);
    rows = await Promise.all(fresh.map(async (r) => ({ ...r, title: tag(await get(r.url), 'title').replace(/\s*\|\s*DeepSeek.*$/i, '') })));
  } else if (kind === 'anthropic') {
    // 新闻页是服务端渲染的卡片：<time>日期</time> 后面紧跟 <a href><h3>标题</h3>
    rows = [...(await get(url)).matchAll(/<time[^>]*>([^<]+)<\/time>[\s\S]{0,400}?<a[^>]*href="([^"]+)"[^>]*>\s*<h\d[^>]*>([\s\S]*?)<\/h\d>/g)].map(([, d, href, t]) => ({
      title: decode(t.replace(/<[^>]*>/g, '')).trim(),
      url: new URL(decode(href), url).href,
      time: iso(d),
    }));
  } else if (kind === 'papers') {
    // 每日论文：只要点赞多的
    rows = JSON.parse(await get(url)).filter((p) => p.paper?.upvotes >= PAPER_UP).map((p) => ({ title: p.title || p.paper.title, url: `https://huggingface.co/papers/${p.paper.id}`, time: iso(p.paper.submittedOnDailyAt || p.publishedAt), text: p.paper.summary?.length >= FULL_MIN ? p.paper.summary : undefined }));
  } else if (kind === 'trending') {
    rows = parseTrending(await get(url)).filter((r) => r.stars >= TREND_UP && isAI(r.title)).sort((a, b) => b.stars - a.stars).slice(0, 3).map((r) => ({ ...r, time: new Date(now).toISOString() }));
  } else if (kind === 'wp') {
    // WordPress 公开接口：标题、时间、正文都在里面
    rows = JSON.parse(await get(url)).map((p) => ({ title: decode(p.title.rendered), url: p.link, time: iso(p.date_gmt), ...feedText([p.content.rendered], FULL_MIN) })).filter((r) => isAI(r.title));
  } else {
    rows = parseFeed(await get(url), tz, FULL_TEXT.has(siteId) ? FULL_MIN : undefined);
    if (kind === 'rss-ai') rows = rows.filter((r) => isAI(r.title));
    // Release 标题常是版本号，补上项目名
    if (kind === 'release') rows = rows.map((r) => ({ ...r, title: r.title.toLowerCase().includes(name.toLowerCase()) ? r.title : `${name} ${r.title}` }));
  }
  // 时间在未来的（多半是时区写错）先不收，等时间到了再说，免得一直排在最前面
  return rows
    .filter((r) => r.title && /^https?:\/\//.test(r.url) && inWindow(r.time, now))
    .map((r) => ({ id: idOf(r.url), site_id: siteId, site_name: name, source: name, title: r.title, url: r.url, published_at: r.time, ...(r.text && { text: r.text }) }));
}

// 单个源失败只跳过它；返回 failed 让调用方决定要不要清旧分数
export async function collectNews(now = Date.now()) {
  const res = await Promise.allSettled(SOURCES.map((s) => fetchSource(s, now)));
  const seen = new Set();
  const items = [];
  const failed = [];
  res.forEach((r, i) => {
    if (r.status === 'rejected') return failed.push(`${SOURCES[i][1]}：${r.reason?.message}`);
    for (const it of r.value) if (!seen.has(it.id) && seen.add(it.id)) items.push(it);
  });
  items.sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  return { generated_at: new Date(now).toISOString(), window_hours: WINDOW_MS / 3600e3, failed, items };
}
