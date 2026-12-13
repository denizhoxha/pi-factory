// Lint rules of the lit-components bundle, loaded by tools/lint.mjs next to the project's own tools/lint-rules.mjs.
// Each rule has a bad and a good example in bundle.json ("examples"), and the bundle's tests run them.
const lines = (src) => src.split('\n').map((text, i) => ({ code: text.replace(/\/\/.*$/, ''), line: i + 1 }));
const SRC = /^src\/.*\.ts$/;
export default [
  { name: 'fetch-only-in-services', files: SRC, check: (src, file) => /^src\/services\//.test(file) ? [] : lines(src).filter((l) => /(^|[^.\w])fetch\s*\(/.test(l.code))
      .map((l) => ({ line: l.line, message: 'fetch( outside src/services. Put the call into a function of src/services and let a controller use it, so that every request has one place for its address, its errors and its test double.' })) },
  { name: 'no-unsafe-html', files: SRC, check: (src) => lines(src).filter((l) => /\bunsafe(HTML|SVG)\s*\(/.test(l.code))
      .map((l) => ({ line: l.line, message: 'unsafeHTML puts text into the page as markup, which lets a script in. Bind the text in the template (${text}); if markup is the contract, ask the human.' })) },
  { name: 'no-state-in-components', files: /^src\/components\/.*\.ts$/, check: (src) => lines(src).filter((l) => /@state\s*\(|\bstate\s*:\s*true\b/.test(l.code))
      .map((l) => ({ line: l.line, message: 'Internal state in a component. A component draws its properties and what its controller holds: move the state into a Reactive Controller in src/controllers.' })) },
];
