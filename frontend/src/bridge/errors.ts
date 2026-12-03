import type { ErrorCode, ErrorParams } from '@saffron/plugin-api';
import { SaffronError } from '@saffron/plugin-api';
export function normalizeError(e: unknown): SaffronError {
  if (e instanceof SaffronError) return e;
  const original = e as { cause?: unknown; message?: string };
  let data = (e as { code?: unknown })?.code ? e : original?.cause;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }
  if (!data || typeof data !== 'object') {
    try {
      data = JSON.parse(original?.message || '');
    } catch {
      data = null;
    }
  }
  const d = data as {
    code?: ErrorCode;
    message?: string;
    detail?: string;
    params?: ErrorParams;
  } | null;
  const params = Object.fromEntries(
    Object.entries(d?.params || {}).filter(([, v]) =>
      ['string', 'number', 'boolean'].includes(typeof v),
    ),
  );
  return new SaffronError(
    d?.code || 'internal',
    d?.message || 'Internal error',
    d?.detail || original?.message,
    params,
  );
}
export function fail(code: ErrorCode, params?: ErrorParams): never {
  throw new SaffronError(code, code, undefined, params);
}
export function base64(data: Uint8Array): string {
  let s = '';
  for (const b of data) s += String.fromCharCode(b);
  return btoa(s);
}
export function bytes(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
