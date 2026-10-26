import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Content Script 单独构建。
 * MV3 的 content_scripts 不支持 ES Module，因此这里用 lib 模式打成 IIFE，
 * 输出到 dist/content/content-script.js。
 * emptyOutDir: false —— 不能清掉主构建（popup / options / service worker）的产物。
 */
export default defineConfig({
  build: {
    target: 'esnext',
    outDir: 'dist',
    emptyOutDir: false,
    cssCodeSplit: false,
    minify: false,
    lib: {
      entry: r('./src/content/index.ts'),
      name: 'WordBuddyContent',
      formats: ['iife'],
      fileName: () => 'content/content-script.js',
    },
  },
});
