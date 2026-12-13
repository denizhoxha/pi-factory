// Lint rules of the react-spa bundle, loaded by tools/lint.mjs next to the project's own tools/lint-rules.mjs.
// Each rule has a bad and a good example in bundle.json ("examples"), and the bundle's tests run them.
const lines = (src) => src.split('\n').map((text, i) => ({ code: text.replace(/\/\/.*$/, ''), line: i + 1 }));
const SRC = /^src\/.*\.tsx?$/;
export default [
  { name: 'fetch-only-in-api', files: SRC, check: (src, file) => /^src\/shared\/api\//.test(file) ? [] : lines(src).filter((l) => /(^|[^.\w])fetch\s*\(/.test(l.code))
      .map((l) => ({ line: l.line, message: 'fetch( outside src/shared/api. Put the call into a function of src/shared/api and use that, so that every request has one place for its address, its errors and its test double.' })) },
  { name: 'no-dangerous-html', files: SRC, check: (src) => lines(src).filter((l) => /\bdangerouslySetInnerHTML\b/.test(l.code))
      .map((l) => ({ line: l.line, message: 'dangerouslySetInnerHTML puts text into the page as markup, which lets a script in. Render the text as children; if markup is the contract, ask the human.' })) },
  { name: 'storage-only-in-shared', files: SRC, check: (src, file) => /^src\/shared\//.test(file) ? [] : lines(src).filter((l) => /\b(localStorage|sessionStorage)\b/.test(l.code))
      .map((l) => ({ line: l.line, message: 'Browser storage outside src/shared. Wrap it in a hook or a function of src/shared, so that features do not depend on where state is kept.' })) },
];
