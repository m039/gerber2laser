import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

export default defineConfig(({ mode }) => {
  // Сборка для Hugo: npx vite build --mode hugo
  if (mode === 'hugo') {
    return {
      plugins: [nodePolyfills()],
      build: {
        outDir: 'dist/hugo',
        emptyOutDir: true,
        rollupOptions: {
          output: {
            entryFileNames: 'gerber2laser.js',
            chunkFileNames: 'gerber2laser-[name].js',
            assetFileNames: 'gerber2laser.[ext]',
          },
        },
      },
    };
  }

  // Обычная сборка в один HTML-файл: npx vite build
  return {
    plugins: [nodePolyfills(), viteSingleFile()],
    build: {
      outDir: 'dist',
      emptyOutDir: false, // Не удаляет папку dist/hugo при пересборке
    },
  };
});
