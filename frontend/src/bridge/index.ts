export * from './errors';
export { createMemoryBackend } from './memory';
export * from './types';
export { createWailsBackend } from './wails';

import { createMemoryBackend } from './memory';
import type { MemorySeed } from './types';
import { createWailsBackend } from './wails';

declare global {
  interface Window {
    __SAFFRON_SEED__?: MemorySeed;
    __SAFFRON_WAILS__?: import('./wails').WailsOptions;
  }
}
export const backend =
  import.meta.env.VITE_BACKEND === 'memory' || import.meta.env.MODE === 'test'
    ? createMemoryBackend(
        typeof window === 'undefined' ? undefined : window.__SAFFRON_SEED__,
      )
    : createWailsBackend(
        typeof window === 'undefined' ? undefined : window.__SAFFRON_WAILS__,
      );
