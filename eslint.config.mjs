/**
 * ESLint del POS (servidor Node y cliente React).
 * Errores = fallos reales (variable no definida, hooks mal llamados, claves duplicadas).
 * Avisos = limpieza (variables sin usar, dependencias de efectos); no frenan `npm run lint`.
 */
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

const realBugs = {
  'no-undef': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-func-assign': 'error',
  'no-import-assign': 'error',
  'no-unreachable': 'error',
  'no-self-assign': 'error',
  'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
  'no-empty': ['warn', { allowEmptyCatch: true }],
  'no-useless-escape': 'off',
  'no-prototype-builtins': 'off',
  'no-control-regex': 'off',
  'no-cond-assign': ['error', 'except-parens'],
  'no-case-declarations': 'off',
  'no-constant-condition': ['warn', { checkLoops: false }],
  'no-inner-declarations': 'off',
  'no-extra-boolean-cast': 'off',
};

export default [
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      'client/public/**',
      'build/**',
      'release/**',
      'android/**',
      'apps/**',
      'packages/**',
      'print-agent/**',
      'whatsapp-bridge/**',
      'uploads/**',
      'tmp_xlsx/**',
      'backups/**',
      'server/efact/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['server/**/*.js', 'scripts/**/*.js', 'electron/**/*.js', 'tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: realBugs,
  },
  {
    files: ['scripts/**/*.mjs', 'eslint.config.mjs', 'client/*.js', 'client/scripts/**/*.{js,mjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: realBugs,
  },
  {
    files: ['client/src/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, __APP_VERSION__: 'readonly', __APP_BUILD_ID__: 'readonly' },
    },
    settings: { react: { version: '18.3' } },
    rules: {
      ...realBugs,
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      'react/jsx-no-undef': 'error',
      'react/jsx-key': 'warn',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
];
