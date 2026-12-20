import { defineConfig, loadEnv } from 'vite'

// Relative base (`./`) lets `dist/` be deployed at any root or subpath.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.VITE_DEV_API || env.BLING_API || 'http://127.0.0.1:8080'
  return {
    base: './',
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2022',
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/api': { target, changeOrigin: true, ws: true },
      },
    },
  }
})
