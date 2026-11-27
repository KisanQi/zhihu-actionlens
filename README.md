# 知势 ActionLens · 内耗病灶切片仪 & 双人优势合盘

> **知乎黑客松 S3・湾区共创季参赛作品原型**（同时作为独立 VIA 性格优势网站的可复用核心诊断模块构建）  
> **完整项目与赛事交接主档**：请查阅上级目录 `../知乎黑客松S3_项目交接.md`

## 一、核心设计架构（前后端零外部依赖，一鱼两吃解耦）

- **`public/`（暗房光学镜头多幕式前端）**
  - `field.js` + `index.html` + `lens.css` + `lens.js`：24 束 VIA 性格优势微光光学透镜入口（`0·Portal`）→ 双路径对焦与直觉校准（`1·Path/Moment/Voice/Calib/Sign`）→ 暗房快门显影（`2·Develop`）→ 七章交互读片室（`00 曝光` / `01 成因` / `02 补光滑块解锁 15:00 倒计时` / `03 光谱` / `04 知乎过来人` / `05 3D 视差个人使用说明书 + 1080p PNG 冲印` / `06 双人优势合盘`）。

- **`src/core/via/`（100% 纯净可商用核心层）**
  - `taxonomy.js`：24 项 VIA 性格优势 × 6 大美德完整字典，`ipipKey` 与本地 `IPIP-VIA 213题（2_计分键.csv）` 逐字对齐。
  - `diagnosisEngine.js`：同时支持黑客松「行为足迹 + 15 秒微情境切片」输入与赛后独立站「213 题标准量表均分 `rawScaleScores`」直连输入，内置单人过载冲突切片 + 双人互补摩擦合盘。
- **`src/adapters/zhihu/`（知乎 S3 专属生态适配层）**
  - `zhihuClient.js`：对接知乎开放平台 `zhihu_search`（权威等级/认证标加权）及黑客松 OAuth（已内置处理 `?authorization_code=` 回调参数偏差、`int64 uid` 无损字符串提取、`code: 20000` 状态码等 5 大实测避坑点）。
  - `curatedPrescriptions.js`：遵循 11.24 宣讲会官方指引，提供 3 组 **0 Token 秒开预设案例**、3 组 **免密模拟知乎足迹画像** 及 **4 秒超时无缝离线兜底真实问答库**。
- **`src/themes/skinConfig.js`（一行切换皮肤隔离层）**
  - `APP_THEME=kanshan`：启用刘看山官方 6 枚透明动图状态镜像（仅限赛期非商用）。
  - `APP_THEME=commercial`：赛后一键剥离全部刘看山与知乎竞赛标识，直接嵌入独立商业站。

## 二、快速启动与验证

```bash
# 零第三方 npm 依赖，无需漫长安装，直接启动：
npm start
# 浏览器打开 http://localhost:3210

# 运行端到端自动化自检：
npm run smoke
```

## 三、部署说明（天然适配知乎 AI Works / CloudBase）

- 纯 Node.js 原生服务 + 轻量 JSON 文件存储（`data/runtime_store.json`），无复杂数据库依赖，可直接按知乎 AI Works 规范打包 ZIP 一键推上线。
- 内置 **防刷爆账单保护锁**：预设案例 0 Token 消耗；自定义输入按单 IP 每日限额（默认 8 次/天）+ 字数截断（180 字）+ MD5 结果缓存保护，超额自动平滑回退确定性 VIA 推理引擎，永不报错或超时转圈。
