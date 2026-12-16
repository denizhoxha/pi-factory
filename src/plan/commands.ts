/**
 * Project commands (`plan.commands`, run through the `check` tool and the window): filling a template's `{args}` (issue #15). Pure, no I/O.
 */

/** One shell word in single quotes: nothing inside is special to bash. */
const quote = (word: string): string => `'${word.replace(/'/g, "'\\''")}'`;

/**
 * The command line for `bash -c`: `run` with every `{args}` filled from `args`.
 * - `'{args}'` (single quotes around it in the template): the whole text, `'` escaped, so it stays one argument.
 * - A bare `{args}`: each whitespace-separated word of `args`, single-quoted, so quotes, `$`, `;`, `|` and backticks are literal; nothing when `args` is empty.
 * A template without `{args}` is returned as it is.
 */
export function fillCommand(run: string, args: string): string {
  const words = args.split(/\s+/).filter(Boolean).map(quote).join(" ");
  const escaped = args.replace(/'/g, "'\\''");
  return run.replace(/'\{args\}'|\{args\}/g, (m) => (m === "{args}" ? words : `'${escaped}'`));
}

/** Every /factory subcommand, as pi lists it and as an unknown subcommand is answered (#81). Kept in step with the reference page. */
export const FACTORY_HELP = "factory new [--flow <id@version>] [--change | --product] [--fix | --light | --full] [--autopilot] <idea> | autopilot [on|off] | fix <bug> | light <idea> | bigger | full | triage <idea> | next [skip] | next accept [note] | testcheck [new|fast] | testcheck accept [note] | restart | " +
  "adapt <pack id> [--version <x.y.z>] <links…> | adapt answer <question> <answer> | adapt skip | adapt next | adapt approve | adapt status | adapt publish <git repository or folder> [--push] | validate | thinking [<kind of agent>] [<level> | default] | why [--role worker] [--autopilot] <command> | flow | " +
  "flow sources | flow add <id> <git:repo#tag> | flow default <id@version>|none | approve | approve-approach <id> | approve-split [milestone] | lesson [<id> accept|not-now|drop] | signoff <id> approve|reject [note] | run | stop | " +
  "accept <milestone> <stage> | proceed [milestone] | rework [milestone] | limits [cap=<n>] [runMinutes=<n>] [tokens=<n>] [minutes=<n>] [turns=<n>] | limits add <tokens> | reopen [stage] | status | ui | db [rebuild] | where <session id>";
