import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import prettier from 'eslint-config-prettier'

// Flat config for the Vite + React + TS frontend. `prettier` is last so it
// switches off every stylistic rule that would fight the formatter — ESLint
// stays focused on correctness (dead code, hook deps, unsafe patterns), not
// spacing. The react-hooks / react-refresh plugins are wired manually (their
// preset objects still ship the legacy `plugins: []` shape flat config rejects).
export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended, prettier],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // This codebase deliberately co-locates a provider + its hook, or helpers
      // beside a component, in one file — fast-refresh granularity isn't worth
      // splitting every such file, so the HMR-only hint is off.
      'react-refresh/only-export-components': 'off',
      // `cond ? a() : b()` and `cond && fn()` as statements are idiomatic here
      // (e.g. `set.has(k) ? set.delete(k) : set.add(k)`), not dead expressions.
      '@typescript-eslint/no-unused-expressions': [
        'error',
        { allowShortCircuit: true, allowTernary: true, allowTaggedTemplates: true },
      ],
      // `any` at SDK / chart-library boundaries is a pragmatic escape hatch —
      // surfaced for future cleanup, not a build blocker.
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-useless-assignment': 'warn',
      // Unused vars are a warning; an underscore prefix opts out (intentional
      // throwaways like `account: _account`).
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
)
