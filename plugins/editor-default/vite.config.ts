import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: () => 'editor.js',
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
