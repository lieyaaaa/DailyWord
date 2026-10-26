import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * MV3 多入口构建：
 *  - popup.html        -> 插件弹窗
 *  - options.html      -> 全屏复习面板 / 数据管理
 *  - background/index.ts -> Service Worker（必须输出为独立 ES Module，且不能代码分割）
 */
export default defineConfig({
  plugins: [react()],
  build: {
    target: 'esnext',
    outDir: 'dist',
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      input: {
        popup: r('./popup.html'),
        options: r('./options.html'),
        background: r('./src/background/index.ts'),
      },
      output: {
        format: 'esm',
        entryFileNames: (chunk) =>
          chunk.name === 'background'
            ? 'background/service-worker.js'
            : 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name].[ext]',
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
