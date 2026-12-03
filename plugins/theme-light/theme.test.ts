import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('ships both themes with all local fonts and UI variables', () => {
  for (const kind of ['light', 'dark']) {
    const css = readFileSync(
      new URL(`../theme-${kind}/theme.css`, import.meta.url),
      'utf8',
    );
    for (const variable of [
      'bg',
      'surface',
      'hover',
      'title',
      'text',
      'muted',
      'faint',
      'accent',
      'on-accent',
      'scrim',
      'float',
      'font',
      'font-bold',
      'mono',
    ])
      expect(css).toContain('--' + variable + ':');
    expect(css).not.toMatch(/https?:/);
    for (const font of [
      'GeistSerif-Regular.woff2',
      'Geist-SemiBold.woff2',
      'Geist-Bold.woff2',
      'GeistMono-Variable.woff2',
      'NotoSerifSC-Variable.ttf',
    ])
      expect(
        existsSync(new URL('../_shared/fonts/' + font, import.meta.url)),
      ).toBe(true);
  }
});
