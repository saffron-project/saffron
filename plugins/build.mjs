import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const pluginRoot = path.dirname(fileURLToPath(import.meta.url));
const fixtureMode = process.argv.includes('--fixtures');
const root = fixtureMode
  ? path.join(pluginRoot, '../testdata/plugins')
  : pluginRoot;
const names = process.argv.slice(2).filter((a) => a !== '--fixtures');
const entries = names.length
  ? names
  : (await readdir(root, { withFileTypes: true }))
      .filter(
        (d) =>
          d.isDirectory() &&
          !d.name.startsWith('_') &&
          d.name !== 'node_modules',
      )
      .map((d) => d.name);
for (const name of entries) {
  const directory = path.join(root, name);
  let manifest;
  try {
    manifest = JSON.parse(
      await readFile(path.join(directory, 'saffron-plugin.json'), 'utf8'),
    );
  } catch {
    continue;
  }
  if (manifest.type === 'theme') {
    await mkdir(path.join(directory, 'dist'), { recursive: true });
    await copyFile(
      path.join(directory, 'theme.css'),
      path.join(directory, 'dist/theme.css'),
    );
    continue;
  }
  await build({
    configFile: false,
    root: directory,
    resolve: {
      conditions: ['worker', 'module', 'production'],
      alias: {
        '@saffron/plugin-api': path.join(
          pluginRoot,
          '../packages/plugin-api/src/index.ts',
        ),
        '@saffron/markdown': path.join(
          pluginRoot,
          '../packages/markdown/src/index.ts',
        ),
      },
    },
    build: {
      target: 'es2022',
      outDir: 'dist',
      emptyOutDir: true,
      lib: {
        entry: path.join(directory, 'main.ts'),
        formats: ['es'],
        fileName: () => 'main.js',
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
}
