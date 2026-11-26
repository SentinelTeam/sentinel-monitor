import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import nextPlugin from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier/flat';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/.next/',
      'store/migrations/',
      'logs/',
      'backups/',
      'frontend/next-env.d.ts',
      'docs/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  { languageOptions: { globals: globals.node } },
  {
    // A name starting with _ says "required here, not used" (a callback's argument, a field left out of a copy).
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['frontend/**/*.{ts,tsx}'],
    plugins: { '@next/next': nextPlugin },
    settings: { next: { rootDir: 'frontend' } },
    rules: { ...nextPlugin.configs['core-web-vitals'].rules },
  },
  { ...reactHooks.configs.flat.recommended, files: ['frontend/**/*.{ts,tsx}', 'tui/**/*.{ts,tsx}'] },
  prettier,
);
