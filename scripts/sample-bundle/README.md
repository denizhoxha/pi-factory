# Sample project for the bundle pictures

Made up, not a real run: a small TypeScript notes app whose plan chose the `ts-three-tier` bundle. `scripts/doc-shots.mjs`
copies it to a temp folder, installs the bundle there with the harness's own code (`installBundles`), links the tools from
`.cache/bundle-tools/ts-three-tier` (run `npm run bundle-tools` first) and renders the Flow tab with the bundle selected.
