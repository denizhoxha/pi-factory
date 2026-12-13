// Lint rules of the java-service bundle, loaded by tools/lint.mjs next to the project's own tools/lint-rules.mjs.
// Each rule has a bad and a good example in bundle.json ("examples"), and the bundle's tests run them.
const lines = (src) => src.split('\n').map((text, i) => ({ code: text.replace(/\/\/.*$/, ''), line: i + 1 }));
export default [
  { name: 'domain-no-framework', files: /^src\/main\/java\/(.*\/)?domain\/.*\.java$/, check: (src) => lines(src).filter((l) => /^\s*import\s+(static\s+)?(jakarta\.|javax\.persistence\.|org\.springframework\.|java\.sql\.)/.test(l.code))
      .map((l) => ({ line: l.line, message: 'The domain layer holds rules and data and uses the JDK only: no framework and no database types (jakarta, org.springframework, java.sql). Define what you need as an interface in application and implement it in adapter.' })) },
  { name: 'no-field-injection', files: /^src\/main\/java\/.*\.java$/, check: (src) => { const ls = lines(src);
      return ls.filter((l, i) => /@(Autowired|Inject)\b/.test(l.code) && /^\s*(@\w+(\([^)]*\))?\s*)*(private|protected|public)?\s*[\w<>,.? ]+\s+\w+\s*;/.test(/;\s*$/.test(l.code) ? l.code : `${l.code} ${ls[i + 1]?.code || ''}`))
        .map((l) => ({ line: l.line, message: 'Field injection. Take what the class needs in its constructor, so that it can be built in a test without a framework.' })); } },
  { name: 'no-system-out', files: /^src\/main\/java\/.*\.java$/, check: (src) => lines(src).filter((l) => /\bSystem\.(out|err)\.print/.test(l.code))
      .map((l) => ({ line: l.line, message: 'System.out in the product. Use a logger (java.lang.System.Logger), so that output has one place and one format.' })) },
];
