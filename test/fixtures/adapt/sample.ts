/** A mapping and a pack as a model would write them for /factory adapt (#50), for the unit and harness tests. */
export const MAPPING_OK = `# Mapping for acme

## Covered
- Analyst and PM clarify the idea — Interview stage, prompt acme-interview.md
- Every contract names an owner — Contract stage, check node {pack}/check.mjs
- Lint before every commit — beforeCommit hook

## Not covered
- The weekly release meeting — people decide it, outside pi-factory

## Refused
- Skip review for hotfixes — R7: a hotfix would be committed before its blocking review is green — instead: a hotfix runs the same review, and a person can waive a stage on the record
`;

/** A pack that passes the engine's checks. `ext` is the flow it extends. */
export function packFiles(id: string, ext = "standard@1.0.0", over: { pack?: any; flow?: any; selfTest?: string } = {}): Record<string, string> {
  const head = { id, version: "1.0.0", extends: ext };
  return {
    "pack.json": JSON.stringify({ ...head, title: "Acme way of delivering", selfTest: "node {pack}/self-test.mjs", ...over.pack }, null, 1),
    "flow.json": JSON.stringify({ ...head, title: "Acme", stages: [
      { id: "interview", prompt: "acme-interview.md", skills: ["{pack}/skills/acme-analyst"] },
      { id: "contract", checks: ["contract-change", { run: "node {pack}/check.mjs", about: "The contract names an owner" }] },
    ], hooks: { beforeCommit: ["node {pack}/check.mjs"] }, ...over.flow }, null, 1),
    "stages/acme-interview.md": "Ask like Acme does.\n",
    "stages/2-contract.md": "Write the contract the Acme way.\n",
    "skills/acme-analyst/SKILL.md": "---\nname: acme-analyst\ndescription: Asks the Acme way\n---\nAsk who owns it.\n",
    "check.mjs": "process.exit(0);\n",
    "self-test.mjs": over.selfTest ?? "process.exit(0);\n",
  };
}
/** The same files under a folder, as a writer in the project would write them. */
export const under = (dir: string, files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([k, v]) => [`${dir}/${k}`, v]));

/** What the read session answers for these sources: Agile's roles and Acme's steps; the hotfix shortcut is refused. */
export const MAPPING_AGILE = `I read both sources.

# Mapping for acme-agile

## Covered
- Analyst and PM clarify the idea; architect; product owner cuts stories — the agile@7.2.1 pack's stages
- Every story has an owner — Contract stage, check node {pack}/check.mjs
- Lint before every commit — beforeCommit hook

## Not covered
- The weekly release meeting — a meeting of people, outside pi-factory

## Refused
- Hotfixes skip code review — R7: a hotfix would be committed while its blocking review is not green — instead: a hotfix runs the same review; a person can waive a stage, and the waiver is recorded
`;
