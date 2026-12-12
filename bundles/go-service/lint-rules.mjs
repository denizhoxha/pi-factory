// Lint rules of the go-service bundle, loaded by tools/lint.mjs next to the project's own tools/lint-rules.mjs.
// Each rule has a bad and a good example in bundle.json ("examples"), and the bundle's tests run them.
const lines = (src) => src.split('\n').map((text, i) => ({ code: text.replace(/\/\/.*$/, ''), line: i + 1 }));
const notTest = (re) => ({ test: (f) => re.test(f) && !/_test\.go$/.test(f) });
export default [
  { name: 'domain-no-io', files: notTest(/^internal\/domain\/.*\.go$/), check: (src) => lines(src).filter((l) => /^\s*(import\s+)?(\w+\s+)?"(net\/http|database\/sql|os|os\/exec|net)"/.test(l.code))
      .map((l) => ({ line: l.line, message: 'The domain layer holds rules and data, and imports no I/O package (net/http, database/sql, os, net). Define what you need as an interface in internal/app and implement it in internal/adapters.' })) },
  { name: 'no-panic', files: notTest(/^internal\/.*\.go$/), check: (src) => lines(src).filter((l) => /(^|[^\w.])panic\(/.test(l.code))
      .map((l) => ({ line: l.line, message: 'panic outside cmd/. Return an error with context (fmt.Errorf("…: %w", err)); only main decides to stop the program.' })) },
  { name: 'no-fmt-print', files: notTest(/^internal\/.*\.go$/), check: (src) => lines(src).filter((l) => /\bfmt\.Print(f|ln)?\(/.test(l.code))
      .map((l) => ({ line: l.line, message: 'fmt.Print in internal/. Use the logger the app layer is given (log/slog), so that output has one place and one format.' })) },
];
