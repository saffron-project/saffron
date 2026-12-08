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
  const reason = typeof params.reason === 'string' ? params.reason : '';
  const marketKey = `error.market.${reason || code}` as MessageKey;
  const text =
    params.context === 'market' && marketKey in messages
      ? t(marketKey)
      : params.context === 'market' && code === 'not_found'
        ? t('error.market.not_found')
        : params.context === 'market' && code === 'unsupported'
          ? t('error.market.unsupported')
          : params.context === 'market' && code === 'already_exists'
            ? t('error.market.already_exists')
            : code === 'invalid' && params.limitMB
              ? `超过大小上限（${params.limitMB} MB）`
              : code === 'invalid' && params.limitFiles
                ? `超过文件数上限（${params.limitFiles} 个）`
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
