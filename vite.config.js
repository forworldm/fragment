import { defineConfig, loadEnv } from "vite";

// root 为 web/；产物为纯静态文件，使用相对路径，可部署在任意子路径下。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  // 本地未配置 VITE_DEV_API 时默认指向随仓库附带的简易模拟后端（npm run mock-server）
  const target = env.VITE_DEV_API || "http://127.0.0.1:8080";

  return {
    root: "web",
    base: "./",
    build: {
      outDir: "../dist",
      emptyOutDir: true,
      target: "es2022",
    },
    server: {
      port: 3000,
      proxy: {
        "/api": { target, ws: true, changeOrigin: true },
      },
    },
  };
});
