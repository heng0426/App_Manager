import type { ThemeMode, UiStyle } from '@/types';

export type { ThemeMode, UiStyle };

const THEME_STORAGE_KEY = 'app-manager.theme';
const UI_STYLE_STORAGE_KEY = 'app-manager.ui-style';

export function getCachedTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'system';
}

export function applyThemeDom(mode: ThemeMode): boolean {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark);
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.classList.toggle('light', !isDark);
  root.setAttribute('data-theme', isDark ? 'dark' : 'light');
  root.style.colorScheme = isDark ? 'dark' : 'light';
  return isDark;
}

export function getCachedUiStyle(): UiStyle {
  try {
    return localStorage.getItem(UI_STYLE_STORAGE_KEY) === 'glass' ? 'glass' : 'heroui';
  } catch {
    return 'heroui';
  }
}

export function applyUiStyleDom(style: UiStyle): void {
  document.documentElement.setAttribute('data-ui-style', style);
  try {
    localStorage.setItem(UI_STYLE_STORAGE_KEY, style);
  } catch {
    // ignore
  }
}
