import { cookies } from 'next/headers';

export type Theme = 'light' | 'dark';

// Set by the theme toggle (frontend/reader/ThemeToggle.tsx). Light unless the reader chose dark.
export async function currentTheme(): Promise<Theme> {
  return (await cookies()).get('theme')?.value === 'dark' ? 'dark' : 'light';
}
