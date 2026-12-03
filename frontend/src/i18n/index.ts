import type { ErrorCode, ErrorParams } from '@saffron/plugin-api';
import { messages } from './zh-CN';
export type MessageKey = keyof typeof messages;
export function t(
  k: MessageKey,
  p: Record<string, string | number> = {},
): string {
  return messages[k].replace(/\{(\w+)\}/g, (_, n) => String(p[n] ?? ''));
}
export function errorText(code: ErrorCode, params: ErrorParams = {}): string {
  const text =
    code === 'invalid' && params.limitMB
      ? `超过大小上限（${params.limitMB} MB）`
      : t(`error.${code}`);
  return (
    text + (params.name || params.path ? `：${params.name || params.path}` : '')
  );
}
export function formatCount(n: number) {
  return n.toLocaleString('en-US');
}
export function formatDateTime(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
