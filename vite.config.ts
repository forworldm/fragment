import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

// Relative base (`./`) + hash router lets `dist/` be deployed at any root or subpath.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.VITE_DEV_API || env.BLING_API || 'http://127.0.0.1:8080'

  return {
    base: './',
    plugins: [vue()],
    resolve: { alias: { '@': `${import.meta.dirname}/src` } },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2022',
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        // Keep the browser's Host so it matches Origin: login and WebSSH verify it.
        '/api': { target, changeOrigin: false, ws: true },
      },
    },
  }
})
