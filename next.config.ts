import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Docker 部署: 生成自包含的最小运行时目录
  output: "standalone",
  // ali-oss 的依赖树（urllib/proxy-agent）有 Turbopack 静态分析不了的老式 require，
  // 标记为服务端外部包，构建不打包、运行时由 Node 从 node_modules 直接 require。
  // mammoth / unpdf（文档解析）同理：前者按需读文件、后者动态加载 pdf.js 包，
  // 打进 bundle 容易在构建期解析失败。
  serverExternalPackages: ["ali-oss", "mammoth", "unpdf"],
};

export default nextConfig;
