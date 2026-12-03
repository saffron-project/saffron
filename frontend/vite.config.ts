import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [svelte({ preprocess: vitePreprocess({ script: true }) })],
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
