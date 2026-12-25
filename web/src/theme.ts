import { createSignal } from 'solid-js';

export type Theme = 'system' | 'light' | 'dark';
const system = matchMedia('(prefers-color-scheme: dark)');
const [theme, setTheme] = createSignal<Theme>((localStorage.getItem('theme') as Theme) ?? 'system');
export { theme };
function paint() {
  const dark = theme() === 'dark' || (theme() === 'system' && system.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = dark ? '#0a0a0c' : '#fbfbfd';
}
export function applyTheme(value: Theme) { localStorage.setItem('theme', value); setTheme(value); paint(); }
system.addEventListener('change', paint);
