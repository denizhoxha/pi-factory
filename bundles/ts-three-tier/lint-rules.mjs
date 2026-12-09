// Lint rules of the ts-three-tier bundle, loaded by tools/lint.mjs next to the project's own tools/lint-rules.mjs.
// Each rule has a bad and a good example in bundle.json ("examples"), and the bundle's tests run them.
const lines = (src) => src.split('\n').map((text, i) => ({ code: text.replace(/\/\/.*$/, ''), line: i + 1 }));
export default [
  { name: 'ui-no-sql', files: /^src\/ui\/.*\.tsx?$/, check: (src) => lines(src).filter((l) => /\b(SELECT\s+[\w*].*\bFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i.test(l.code))
      .map((l) => ({ line: l.line, message: 'SQL in the UI layer. Ask the api layer for the data; only the data layer talks to the database.' })) },
  { name: 'server-no-dom', files: /^src\/(api|data)\/.*\.tsx?$/, check: (src) => lines(src).filter((l) => /\b(document|window)\s*\./.test(l.code))
      .map((l) => ({ line: l.line, message: 'The api and data layers run on the server, where there is no document or window. Return data; the ui layer draws it.' })) },
];
