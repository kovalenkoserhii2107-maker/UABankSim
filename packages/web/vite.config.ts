import { defineConfig } from 'vite';

export default defineConfig({
  root: 'packages/web',
  base: './',
  css: {
    // Розгортає light-dark() і вкладеність для браузерів, старших за 2024 рік.
    transformer: 'lightningcss',
    lightningcss: { targets: { chrome: 105 << 16, safari: 16 << 16, firefox: 110 << 16 } },
  },
  build: {
    target: ['chrome105', 'safari16', 'firefox110'],
    cssMinify: 'lightningcss',
    outDir: '../../dist-web',
    emptyOutDir: true,
    // Один файл на все: так збірку можна відкрити без сервера і опублікувати
    // як статичну сторінку.
    assetsInlineLimit: 1024 * 1024,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        entryFileNames: 'app.js',
        assetFileNames: 'app.[ext]',
      },
    },
  },
});
