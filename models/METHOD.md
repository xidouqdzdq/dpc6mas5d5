# 模型斩杀线口径

- 能力：Epoch AI Capabilities Index（ECI），见 eci_scores.csv。来源 Epoch AI（epoch.ai），按 CC BY 4.0 署名使用。
- 价格：models.dev（MIT），见 prices.json，单位美元/百万 tokens；页面上 1 token 约等于 1 个汉字。
- **斩杀**：模型 A 的价格不比 B 贵，能力也不比 B 低（至少一项严格更好），就记为 A 斩杀 B。默认维度是“输出价 × 能力”，页面上可以换成输入价、缓存价、上下文、最大输出、供应商数、发布时间等。缺数据的模型在该维度下不参与。
- **领跑最久**：按发布时间回放，ECI 创新高即登顶，记到被下一个超过为止的天数。
- providers.json：np = 多少家供应商提供这个模型，lo = 所有供应商里最低输出价。
