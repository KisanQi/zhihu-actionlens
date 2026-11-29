# 知势 ActionLens · 你站的这个路口，有人走过

知乎黑客松 S3 · 湾区共创季参赛作品（知己小队）。说出你正在犹豫的选择，看知乎上亲身走过每条路的人后来怎样（原话 + 过了多久 + 后不后悔），再拿走一个今晚 15 分钟就能试、随时可以反悔的一小步，由刘看山陪跑完成后冲印回执。

赛事与项目的完整交接见上级目录 `../知乎黑客松S3_项目交接.md`。

## 它怎么工作

1. **高频精校路口库（`< 50ms` 秒开）**：离线深筛并经代码级原文逐字子串校验 + 人工复核的 **12 个高频人生路口**（共 97 位真实亲历者，按路分栏对照，支持「只看 后悔」反幸存者偏差筛选）。
2. **自由打字混合引擎**：提交一句话后，先匹配最近的高频路口并原样引用用户短语点破核心顾虑；遇到未收录的长尾抉择时，`runReading`（拆解双路与核心掂量）与 `runVoices`（携带原话检索 `zhihu_search`、挑同类亲历者并提炼 15 分钟可反悔小步）并行起跑。
3. **15 分钟陪跑与暗房回执**：小步署名致谢原答主，刘看山五态伴随计时，做完冲印 **1080p 高清 PNG 回执卡** 或一键复制为知乎想法。内置双层心理危机安全熔断（直转 `12356` 热线）。

## 目录

```text
src/
  server.js                 HTTP 服务与接口（零 npm 依赖）
  pipeline.js               主链路：读原话 ‖ 找过来人 → 汇合
  core/via/
    taxonomy.js             24 项优势字典
    insightEngine.js        两段提示词与结果校验、原话检索词、危机识别
    diagnosisEngine.js      规则引擎（备用）与双人合盘
  adapters/
    llm/llmClient.js        OpenAI 兼容调用、每日预算、结果缓存
    zhihu/zhihuClient.js    知乎检索（限速排队）、OAuth、足迹读取
    zhihu/presets.js        三个演示瞬间与示例足迹
  themes/skinConfig.js      皮肤与刘看山陪跑素材
public/                     暗房界面：入口 → 对焦 → 显影 → 读片（显影/过来人/这一步/回执）
data/
  preset_cache.json         演示瞬间的真实运行结果（随包发布）
  voices_pool.json          按优势预取的真实知乎回答（检索不可用时使用）
  runtime_store.json        运行时数据（不入库）
scripts/
  build_presets.js          生成上面两个随包数据
  eval_sentences.js         20 句真话验收
  smoke_test.js             离线冒烟测试
  set_env.js                写本地 .env（不回显）
```

## 运行

```bash
npm start                 # http://localhost:3210
npm run smoke             # 离线冒烟测试（9 组端到端断言，不花钱、不联网）
npm run preflight         # 部署上线前配置、密钥脱敏与随包数据完整性排雷（加 --prod 按公网标准严查）
npm run eval              # 20 句真话走完整链路，看实际质量和耗时
npm run build:presets     # 重新生成 preset_cache.json 与 voices_pool.json
```

配置见 `.env.example`。密钥只放在本地 `.env` 或部署平台的环境变量里。

## 已知限制

- 知乎检索接口每个密钥约每秒 2 次请求，代码里做了全局排队和重试。
- 推理型大模型单次调用可能要 15–30 秒；两条线并行后，第一屏取决于“读原话”那一次，过来人随后到。三个演示瞬间走预先缓存，秒开。
- 真实知乎授权要等 12 月 5 日赛事开放凭证；本机可设 `ZHIHU_DEV_SELF_FOOTPRINT=1` 用开发者本人账号调试足迹，线上不要开。
