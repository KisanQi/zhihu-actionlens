FROM node:22-alpine

WORKDIR /app

# 生产环境硬锁：
# - 默认监听 3210（若云托管平台注入 PORT，src/server.js 会自动优先读取）
# - 强制将 ZHIHU_DEV_SELF_FOOTPRINT 设为空串，彻底锁死 /api/auth/dev-self 本人足迹调试接口
ENV NODE_ENV=production \
    PORT=3210 \
    APP_THEME=kanshan \
    ZHIHU_DEV_SELF_FOOTPRINT=""

# 零外部 npm 依赖，无需 npm install，秒级构建
COPY package.json .gitignore ./
COPY src ./src
COPY public ./public
COPY data ./data
COPY scripts ./scripts

# ⚠️ 关键避坑：切勿声明 VOLUME ["/app/data"]，也切勿把宿主机空目录挂载到 /app/data！
# 原因：服务端从 /app/data 读取随包静态库（crossroads.json、crossroads_exclude.json、preset_cache.json、voices_pool.json），
# 同时向 /app/data/runtime_store.json 写入运行期切片与限流计数。若把空卷挂到 /app/data 会把随包数据全部遮盖！
# 单实例云托管可直接使用容器内持久化；云主机如需跨重建保留状态，请先在宿主机创建 `{}` 文件再单文件挂载 runtime_store.json。

EXPOSE 3210

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "const http=require('http');const req=http.get({host:'127.0.0.1',port:process.env.PORT||3210,path:'/api/health',timeout:4000},res=>{res.resume();process.exit(res.statusCode===200?0:1)});req.on('error',()=>process.exit(1));req.on('timeout',()=>{req.destroy();process.exit(1)});"]

CMD ["node", "src/server.js"]
