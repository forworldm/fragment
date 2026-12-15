import { defineConfig, loadEnv } from "vite";

// root 为 web/；产物为纯静态文件，使用相对路径，可部署在任意子路径下。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  const target = env.VITE_DEV_API;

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
