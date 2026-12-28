import assert from 'node:assert/strict';
import test from 'node:test';
import { eventsOf, htmlToText, isZh, keep, mergeFeed, parseJson, profileOf, scoreOf, takeExpired } from './news.mjs';
import { groupSizes, isAI, parseFeed, parseTrending, inWindow } from './sources.mjs';
import { applyFix, cleanPost, linksOf, pick, POLITICS, slugOf } from './blog.mjs';


test('keep 只放行公网 http(s)、合法 id、非黑名单非广告的条目', () => {
  const ok = { id: '8ba908e15d8f54860462cf69a731522b94c04fbe', url: 'https://www.qbitai.com/2026/12/1.html', title: 'OpenAI 发布新模型' };
  assert.equal(keep(ok), true);
  for (const bad of [
    { ...ok, url: 'javascript:alert(1)' },
    { ...ok, url: 'http://192.168.1.1/admin' },
    { ...ok, url: 'http://2130706433/' }, // 127.0.0.1 的整数写法
    { ...ok, url: 'http://[::1]/' },
    { ...ok, url: 'https://x.com/sama/status/1' },
    { ...ok, title: '【广告】某某课程' },
    { ...ok, id: '../../etc/passwd' },
    { ...ok, id: '__proto__' },
  ]) assert.equal(keep(bad), false, JSON.stringify(bad));
});

test('htmlToText 取正文、去脚本、解实体', () => {
  const html =
    '<html><head><title>t</title></head><body><nav>菜单</nav><script>var a=1</script>' +
    '<article><p>第一段 &amp; 引用&#65;</p><p>第二段&nbsp;内容</p></article></body></html>';
  assert.equal(htmlToText(html), '第一段 & 引用A\n第二段 内容');
  // 公众号正文：从 js_content 所在标签开始截，标签属性不能漏进正文
  assert.equal(htmlToText('<div class="nav">导航</div><div id="js_content" style="visibility: hidden;"><p>正文</p></div>'), '正文');
});

test('parseJson 能读带代码块的输出，坏输出返回 null', () => {
  assert.deepEqual(parseJson('```json\n{"1":9,"2":3}\n```'), { 1: 9, 2: 3 });
  assert.equal(parseJson('抱歉，无法处理'), null);
  assert.equal(parseJson(null), null);
});

test('parseFeed 认 RSS item（CDATA、实体）和 Atom entry（link href）', () => {
  const rss = '<rss><channel><atom:link href="https://x.com/self"/><item><title><![CDATA[GPT &amp; Claude]]></title><link>https://a.com/1</link><pubDate>Fri, 11 Dec 2026 19:00:00 GMT</pubDate></item></channel></rss>';
  assert.deepEqual(parseFeed(rss), [{ title: 'GPT & Claude', url: 'https://a.com/1', time: '2026-12-11T19:00:00.000Z' }]);
  const atom = '<feed><entry><title>v0.40.22</title><link rel="alternate" href="https://github.com/o/o/releases/tag/v0.40.22"/><updated>2026-12-11T15:53:00Z</updated></entry></feed>';
  assert.deepEqual(parseFeed(atom), [{ title: 'v0.40.22', url: 'https://github.com/o/o/releases/tag/v0.40.22', time: '2026-12-11T15:53:00.000Z' }]);
  assert.equal(parseFeed('<item><title>x</title><pubDate>bad</pubDate></item>')[0].time, '');
});

test('scoreOf 读 [分数, 中文标题]，兼容纯数字，夹住越界值', () => {
  assert.deepEqual(scoreOf([7, ' OpenAI 发布新模型 ']), [7, 'OpenAI 发布新模型', [], null]);
  assert.deepEqual(scoreOf(8), [8, '', [], null]);
  assert.deepEqual(scoreOf(['12', 3]), [10, '', [], null]);
  assert.deepEqual(scoreOf(undefined), [0, '', [], null]);
});

test('groupSizes 把同一天、只差参数量的模型并成一条', () => {
  const m = (id, d = '2026-12-07') => ({ id, createdAt: `${d}T08:00:00Z` });
  const out = groupSizes([m('t/WeMM-Omni-35B-A3B'), m('t/WeMM-Omni-9B'), m('t/WeMM-Omni-0.9B'), m('t/Other-9B'), m('t/WeMM-Omni-4B', '2026-12-08')]);
  assert.deepEqual(out.map(([x, n]) => [x.id, n]), [['t/WeMM-Omni-35B-A3B', 3], ['t/Other-9B', 1], ['t/WeMM-Omni-4B', 1]]);
});

test('mergeFeed 保留窗口内的旧条目、去重、按时间倒序', () => {
  const now = Date.parse('2026-12-17T00:00:00Z'), w = 7 * 864e5;
  const a = { id: 'a', published_at: '2026-12-16T00:00:00Z' }, b = { id: 'b', published_at: '2026-12-15T00:00:00Z' }, old = { id: 'c', published_at: '2026-12-01T00:00:00Z' };
  assert.deepEqual(mergeFeed([b], [a, { ...b, title: '旧' }, old], w, now).map((x) => x.id), ['a', 'b']);
});

test('isAI 认中英文 AI 标题，放过普通科技新闻', () => {
  for (const t of ['腾讯混元发布新版本', 'OpenAI launches GPT-6', '字节具身机器人亮相', 'Claude Code 更新', 'Neue KI-Verordnung der EU', '생성형 검색 개편', 'AIの安全性研究責任者が退社']) assert.equal(isAI(t), true, t);
  for (const t of ['LG 预告 OLED 显示器 45GX950C', '小米汽车 12 月交付破 4 万', 'Heroes sign free agent outfielder', 'Federal agents raid warehouse']) assert.equal(isAI(t), false, t);
});

test('scoreOf 读第三项公司列表，去重限长', () => {
  assert.deepEqual(scoreOf([7, '标题', ['OpenAI', 'OpenAI', ' Samsung ', 3]]), [7, '标题', ['OpenAI', 'Samsung'], null]);
  assert.deepEqual(scoreOf([7, '标题']), [7, '标题', [], null]);
  assert.deepEqual(scoreOf([5, '标题', [], ['game', 'game', '乱写', 'constructor']]), [5, '标题', [], ['game']]);
});

test('profileOf 清洗公司资料，坏字段置空，缺名字整条丢掉', () => {
  assert.deepEqual(profileOf({ zh: '三星', aliases: ['三星', 'Samsung', 'x'], domain: 'Samsung.com', cc: 'KR', ticker: '005930.KS' }), { zh: '三星', aliases: ['三星', 'Samsung'], domain: 'samsung.com', cc: 'KR', ticker: '005930.KS' });
  assert.deepEqual(profileOf({ zh: '某', aliases: ['某公司'], domain: 'evil.com/<x>', cc: 'kr', ticker: null }), { zh: '某', aliases: ['某公司'], domain: null, cc: null, ticker: null });
  assert.equal(profileOf(null), null);
  assert.equal(profileOf({ zh: '', aliases: ['a b'] }), null);
});

test('takeExpired 把出窗口的文章连正文、分数搬走，按北京日期分组', () => {
  const cache = { scores: { a: 7, b: 5 }, ind: { a: ['game'] }, items: { a: { title: '旧', body: '正文', time: '2026-12-10T17:00:00Z' }, b: { title: '新', body: '正文', time: '2026-12-19T00:00:00Z' } } };
  assert.deepEqual(takeExpired(cache, new Set(['b'])), { '2026-12-11': { a: { title: '旧', body: '正文', time: '2026-12-10T17:00:00Z', score: 7, ind: ['game'] } } });
  assert.deepEqual(Object.keys(cache.items), ['b']);
});

test('isZh：日文、韩文、德文不算中文，夹英文名的中文算', () => {
  for (const t of ['Google DeepMind・AI安全性研究責任者のニール・ナンダ氏が退社', '구글, AI 코딩 에이전트 토큰 최대 50% 절감', 'KI-Agenten als Angreifer', '']) assert.equal(isZh(t), false, t);
  for (const t of ['OpenAI 撤销研究与安全团队合并，五个月后重回首席研究官直属', 'Mistral 发布 Mistral 5 Nano 与 Flash 开源模型预览版', 'datasette-agent-sandbox 0.1a0 发布，为 Datasette Agent 增加沙箱']) assert.equal(isZh(t), true, t);
});

test('eventsOf：同一件事归到最早那条，乱给的编号不算，滚出窗口的旧组不拆', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  assert.deepEqual(eventsOf([[3, 1], [2, 99], 'x', [1, 4]], items), { a: 'a', c: 'a' });
  assert.deepEqual(eventsOf([[2, 3]], items, { b: 'old', d: 'old' }), { b: 'old', c: 'old', d: 'old' });
  assert.deepEqual(eventsOf(null, items, { b: 'a' }), {});
});

test('不带时区的时间按来源时区算；未来时间不收', () => {
  const x = (d) => `<item><title>x</title><link>https://a.com/1</link><pubDate>${d}</pubDate></item>`;
  assert.equal(parseFeed(x('2026-12-24 17:50:00'), '+09:00')[0].time, '2026-12-24T08:50:00.000Z');
  assert.equal(parseFeed(x('2026-12-24 17:50:00'))[0].time, '2026-12-24T17:50:00.000Z');
  assert.equal(parseFeed(x('Thu, 24 Dec 2026 17:50:00 GMT'), '+09:00')[0].time, '2026-12-24T17:50:00.000Z');
  assert.equal(parseFeed(x('Thu, 24 Dec 2026 17:50:00 GMT'), '!+08:00')[0].time, '2026-12-24T09:50:00.000Z'); // 源里的 GMT 写错了
  const now = Date.parse('2026-12-24T10:00:00Z');
  assert.equal(inWindow('2026-12-24T17:50:00Z', now), false);
  assert.equal(inWindow('2026-12-24T08:50:00Z', now), true);
  assert.equal(inWindow('', now), false);
});

test('订阅源自带的长正文留给写稿用，短简介不留', () => {
  const x = (d) => `<item><title>x</title><link>https://a.com/1</link><pubDate>Fri, 11 Dec 2026 19:00:00 GMT</pubDate><description>${d}</description></item>`;
  assert.equal(parseFeed(x('&lt;p&gt;' + '正文'.repeat(400) + '&lt;/p&gt;'))[0].text, '正文'.repeat(400));
  assert.equal('text' in parseFeed(x('一句话简介'))[0], false);
  // 给的就是全文的源，短文也留
  assert.equal(parseFeed(x('快讯'.repeat(60)), 'Z', 80)[0].text, '快讯'.repeat(60));
  assert.equal('text' in parseFeed(x('快讯'.repeat(60)))[0], false);
});

const BODY = `## 第一节\n\n${'他把一件大活交给模型去做，第二天早上起来收货。'.repeat(26)}`;
const POST = { title: '睡一觉起来活干完了', lead: '一位教授把几件大活交给模型，有的只写一句话就去睡了，第二天早上起来一件件验收，结论是平常的活大多能用。', body: BODY, chart: { t: '能直接用吗', bars: [['平常', [[52, '直接用'], [33, '改一改']]]], n: '共 5327 项任务' }, list: null, tries: [[1, '小游戏', '能玩'], [9, '没有这个', '']] };

test('精读：合格的留下，图里的数字原文没有就不要图，链接只能从原文里挑', () => {
  const src = 'About 52% were usable and 33% needed fixes across 5,327 tasks.', links = [['game', 'https://a.com/g']];
  const p = cleanPost(POST, src, links);
  assert.equal(p.chart.bars[0][1][0][0], 52);
  assert.equal(cleanPost({ ...POST, lead: POST.lead + '共861次AI' }, src).lead.slice(-10), '共 861 次 AI');
  assert.deepEqual(p.tries, [['小游戏', 'https://a.com/g', '能玩']]);
  assert.equal(cleanPost(POST, 'About 152% and 33.5%', links).chart, null);
  assert.equal(cleanPost({ ...POST, title: 'All In English Title' }, src), null);
  assert.equal(cleanPost({ ...POST, body: BODY + '<script>' }, src), null);
  assert.equal(cleanPost({ ...POST, body: '太短' }, src), null);
  assert.equal(cleanPost({ ...POST, list: { t: '清单', k: ['交代', '收到'], rows: [['一', '', '甲乙', '丙丁']] } }, src, links).list, null);
  assert.equal(cleanPost(null, src), null);
});
test('精读核实：原句唯一才替换；挑文章看分数、作者间隔和每天上限', () => {
  assert.deepEqual(applyFix({ a: '他写了八万行代码', b: '好的' }, [['八万行代码', '八点七万行代码'], ['没有这句话', 'x'], 'bad']), [{ a: '他写了八点七万行代码', b: '好的' }, 1]);
  const now = Date.parse('2026-12-29T04:00:00Z'), c = (id, a, score) => ({ id, a: [a], score, time: '2026-12-28T00:00:00Z' });
  const db = { seen: { bad: { f: 2 } }, posts: [{ id: 'old', author: 'z', at: '2026-12-27T04:00:00Z' }] };
  assert.deepEqual(pick([c('a1', 'a', 8), c('a2', 'a', 9), c('b1', 'b', 7), c('c1', 'c', 6), c('z1', 'z', 10), c('bad', 'd', 9), c('e1', 'e', 7), c('f1', 'f', 7)], db, now).map((x) => x.id), ['a2', 'b1', 'e1']);
  assert.equal(slugOf('x', 'https://a.com/p/Hello-World.html?x=1'), 'x-hello-world');
  assert.ok(POLITICS.test('Congress Is Sleepwalking') && !POLITICS.test('Software warehouse'));
  assert.deepEqual(linksOf('<a href="https://x.com/a">t</a><a href="https://demo.app/">Play</a><a href="https://me.com/b">b</a>', 'me.com'), [['Play（demo.app）', 'https://demo.app/']]);
});
test('GitHub 热门：仓库名、简介、今日星数', () => {
  assert.deepEqual(parseTrending('<article><h2 class="a"><a href="/o/r"></a></h2><p class="b">An <b>AI</b> tool</p><span>1,234 stars today</span></article><article>x</article>'), [{ title: 'GitHub 今日热门项目 o/r：An AI tool', url: 'https://github.com/o/r', stars: 1234 }]);
});
test('GitHub 热门每天最多留 3 个，再上榜的按第一次的时间算', () => {
  const now = Date.parse('2026-12-29T04:00:00Z'), g = (id, h) => ({ id, site_id: 'gh-hot', published_at: `2026-12-29T0${h}:00:00Z` });
  const out = mergeFeed([g('a', 3), g('b', 3)], [g('a', 1), g('c', 1), g('d', 1), { id: 'n', site_id: 'x', published_at: '2026-12-29T00:00:00Z' }], 7 * 864e5, now);
  assert.deepEqual(out.map((x) => x.id).sort(), ['a', 'b', 'c', 'n']);
  assert.equal(out.find((x) => x.id === 'a').published_at, '2026-12-29T01:00:00Z');
});
