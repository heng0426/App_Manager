import { toast as heroToast } from '@heroui/react';
import { toast as glassToast } from '@/components/liquid-glass/glass-toast';
import { applyUiStyleDom } from '@/lib/theme';
import type { UiStyle } from '@/types';

let currentUiStyle: UiStyle = 'heroui';

export function setDocumentUiStyle(style: UiStyle): void {
  currentUiStyle = style;
  applyUiStyleDom(style);
}

export function getCurrentUiStyle(): UiStyle {
  return currentUiStyle;
}

export function dispatchNotify(kind: 'success' | 'error' | 'info' | 'warning', message: string): void {
  if (currentUiStyle === 'glass') {
    if (kind === 'success') glassToast.success(message);
    else if (kind === 'error') glassToast.error(message);
    else glassToast.info(message);
    return;
  }

  if (kind === 'success') heroToast.success(message, { timeout: 2600 });
  else if (kind === 'error') heroToast.danger(message, { timeout: 3800 });
  else if (kind === 'warning') heroToast.warning(message, { timeout: 3200 });
  else heroToast.info(message, { timeout: 2800 });
}
