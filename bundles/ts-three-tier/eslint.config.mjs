// ESLint rules of the ts-three-tier bundle: few, each with a bad and a good example in bundle.json.
//   node_modules/.bin/eslint --no-warn-ignored -c tools/bundle/ts-three-tier/eslint.config.mjs <file>
import tseslint from 'typescript-eslint';
export default [
  { files: ['**/*.ts', '**/*.tsx'], languageOptions: { parser: tseslint.parser }, plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': 'error',
      'eqeqeq': 'error',
    } },
];
