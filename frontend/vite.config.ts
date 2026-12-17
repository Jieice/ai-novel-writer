import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/',
  server: {
    port: 5173,
    proxy: {
      '/book': {
        target: 'http://127.0.0.1:18765',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: resolve(__dirname, '../novel-assistant/web'),
    emptyOutDir: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve(__dirname, 'studio-next.html'),
      output: {
        entryFileNames: 'studio-next.js',
        chunkFileNames: 'studio-next-[name].js',
        assetFileNames: (info) =>
          info.name && info.name.endsWith('.css') ? 'studio-next.css' : 'studio-next-[name][extname]',
        inlineDynamicImports: true,
      },
    },
  },
})
