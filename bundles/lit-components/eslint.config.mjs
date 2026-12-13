// ESLint rules of the lit-components bundle: few, each with a bad and a good example in bundle.json.
//   node_modules/.bin/eslint --no-warn-ignored -c tools/bundle/lit-components/eslint.config.mjs <file>
import lit from 'eslint-plugin-lit';
import wc from 'eslint-plugin-wc';
import tseslint from 'typescript-eslint';
export default [
  { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser }, plugins: { '@typescript-eslint': tseslint.plugin, lit, wc },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': 'error',
      'eqeqeq': 'error',
      'lit/binding-positions': 'error',
      'lit/no-duplicate-template-bindings': 'error',
      'wc/no-constructor-attributes': 'error',
      'lit/no-this-assign-in-render': 'error',
      'wc/no-closed-shadow-root': 'error',
    } },
];
