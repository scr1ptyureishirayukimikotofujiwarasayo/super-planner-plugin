# Super Planner Plugin

A planning and one-shot coding plugin for [OpenCode](https://opencode.ai).

- **Planning** — `analyse-plan` investigates a problem, asks an **idea-generation** subagent for fresh ideas, drafts a plan, and hands the draft to a **checklist** subagent that finds what is missing.
- **One-shot coding** — `os-coder` takes a coding request from brief to checked code in a single run: **coding-rules-maker** writes the session's coding rules, **code-writer** implements the code, and **error-checker** verifies the code against those rules.

- **Read-only planning** — the planning agents never edit project files or run shell commands.
- **Layered coding** — rules, implementation, and review are separate agents with narrow permissions.
- **Shared session folders** — every session gets one folder, `~/.opencode/sessions/<session-id>/`, holding planning files (`plan.md`) and coding files (`coding-rules.md`) side by side so `analyse-plan` and `OS-coder` can reuse each other's work.
- **Zero configuration** — install the plugin and all seven agents are registered automatically.
- **Model-agnostic** — agents use whatever model the parent session is using.

## Agents

| Agent | Mode | Role |
| --- | --- | --- |
| `analyse-plan` | `all` (primary or subagent) | Investigates the codebase, generates ideas, drafts the plan, acts on the checklist review, and writes `plan.md` in the shared session folder `~/.opencode/sessions/<session-id>/`. |
| `idea-generation` | `subagent` | Brainstorms concrete ideas across safe, strong, and wild directions, with one top pick. |
| `checklist` | `subagent` | Reviews a draft plan and returns what it covers (`- [x]`) and what is still missing (`- [ ]`), ranked must / should / nice to have. |
| `os-coder` | `primary` | One-shot coding orchestrator. Uses the same shared session folder as `analyse-plan` and runs the rules → code → check pipeline without asking follow-up questions. |
| `coding-rules-maker` | `subagent` | Produces a focused list of coding rules for the language, tooling, and task, saved to `~/.opencode/sessions/<session-id>/coding-rules.md`. |
| `code-writer` | `subagent` | Writes the code for the task following the session's coding rules, then validates it. |
| `error-checker` | `subagent` | Checks whether the written code follows every rule in `coding-rules.md` and reports violations with file/line evidence. |

### How a planning run works

1. **Investigate** — check the shared session folder for existing `plan.md` or `coding-rules.md`, read files, search the codebase, and query read-only MCP tools for context.
2. **Generate ideas** — launch `idea-generation` with a self-contained brief; fold the strongest ideas into the plan.
3. **Draft the plan** — findings, assumptions, ideas, ordered steps, and risks.
4. **Check the plan** — launch `checklist` with the draft; add missing must-have items and anything else worth including.
5. **Save** — write the plan to `~/.opencode/sessions/<session-id>/plan.md` (or `plan.txt`), keeping every other file for that session in the same shared folder.

`analyse-plan` may launch only `idea-generation` and `checklist`. Both subagents are read-only and cannot launch other agents.

### How a one-shot coding run works

1. **Scope** — `os-coder` reads the request, checks the shared session folder for an existing `plan.md` or `coding-rules.md`, locates the project root, and notes the language, tooling, and files the task touches.
2. **Make the rules** — launch `coding-rules-maker` with the task, project path, and exact rules path. It inspects the language, framework, existing conventions, and any `plan.md` in the folder, then writes `~/.opencode/sessions/<session-id>/coding-rules.md`.
3. **Write the code** — launch `code-writer` with the task, acceptance criteria, and rules file path. It implements the code, runs available builds/tests/linters, and reports changed files.
4. **Check the code** — launch `error-checker` with the rules path and changed files. It checks the code rule by rule and reports `PASS` or `FAIL` with must-fix and should-fix violations.
5. **Fix loop** — if there are must-fix violations, `os-coder` sends them back to `code-writer` and re-runs `error-checker`, for at most 2 fix rounds.
6. **Report** — `os-coder` reports what was built, the files changed, the rules path, the checker verdict, validation results, and any remaining issues.

`os-coder` never edits files or runs shell commands itself, and may launch only `coding-rules-maker`, `code-writer`, and `error-checker`. `code-writer` is the only agent that changes project code.

## Install

### From a local clone

Clone the repository, install dependencies, and point OpenCode at the folder. No build step is required.

```sh
git clone https://github.com/<your-username>/super-planner-plugin.git
cd super-planner-plugin
npm install
```

Add the absolute path to the `plugins` list in your global `opencode.json(c)` (usually `~/.config/opencode/opencode.json`) or a project `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/super-planner-plugin"]
}
```

On Windows, use forward slashes or escaped backslashes in the path, for example `"C:/Users/you/super-planner-plugin"`.

### From npm (after publishing the package)

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-super-planner"]
}
```

Config changes reload live; no restart is needed.

## Usage

### Planning

Select the **analyse-plan** agent (or ask your primary agent to use it) and describe what you want planned:

> Use analyse-plan to plan adding OAuth login to this app.

The agent will investigate, generate ideas, review its own draft with the checklist subagent, and save the finished plan to `~/.opencode/sessions/<session-id>/plan.md`. All files for that session stay together in that shared folder; nothing is written directly in `~/.opencode/sessions/`. The reply names the folder and includes:

- **Findings** — what matters, with file paths and line references
- **Assumptions** — anything unverified
- **Ideas** — the strongest generated ideas, marked adopted or not
- **Checklist review** — gaps flagged by the checklist and how they were handled
- **Plan** — numbered, concrete steps
- **Risks / open questions** — only when real ones exist

### One-shot coding

Select the **OS-coder** agent (`os-coder`) and describe the coding task:

> Build a command-line todo app in Python with JSON file storage, add/edit/delete/list commands, and tests.

OS-coder will generate the session's coding rules, write the code, check it against the rules, fix reported violations, and return a report. The rules file is saved at `~/.opencode/sessions/<session-id>/coding-rules.md`, in the same folder `analyse-plan` uses for `plan.md`. The reply includes the files changed, the rules path, the checker verdict, validation results, and assumptions.

## Permissions

The plugin registers the agents with the same rules they use as Markdown agents:

- `analyse-plan` denies edits everywhere except files inside a shared session folder (`~/.opencode/sessions/*/*`), and denies shell commands, image generation, UI tools, and all subagents except `idea-generation` and `checklist`. It cannot write directly in `~/.opencode/sessions/`.
- `idea-generation` and `checklist` deny edits, shell commands, subagents, image generation, and UI tools. They can read files and search the web.
- `os-coder` denies edits and shell commands, and allows only `coding-rules-maker`, `code-writer`, and `error-checker` as subagents. It is a read-only orchestrator.
- `coding-rules-maker` can edit only `~/.opencode/sessions/*/coding-rules.md`; it cannot edit anything else or run shell commands. It reads any existing `plan.md` in the same folder for context.
- `error-checker` is read-only: no edits, shell commands, or subagents.
- `code-writer` can edit project files and run shell commands to implement and validate code. It cannot modify anything under `~/.opencode/sessions/` and cannot launch subagents.

OpenCode's built-in permission defaults still apply on top of these rules.

## Project layout

```text
agents/
  analyse-plan.md        # planner; orchestrates idea-generation and checklist
  idea-generation.md     # idea subagent
  checklist.md           # checklist-review subagent
  os-coder.md            # one-shot coding orchestrator
  coding-rules-maker.md  # writes the session's coding-rules.md
  code-writer.md         # implements the code from the rules
  error-checker.md       # checks the code against the rules file
src/
  index.ts               # plugin entry point; registers agents and injects session folders
test/
  index.test.ts          # parser, permissions, session-folder, and registration tests
```

Agent prompts and permissions live in the `agents/*.md` files. The plugin reads and registers them when it loads, so you can edit those files to tune the agents, then reload OpenCode.

The plugin also adds a short system note to `analyse-plan` and `os-coder` sessions naming that session's shared folder (`~/.opencode/sessions/<session-id>/`), so both orchestrators always know where their files belong. Without the plugin, the Markdown agents read the session ID themselves when they can and fall back to a topic slug.

## Development

Requires Node.js 22.18+ (Node 24 recommended) to run the TypeScript tests directly.

```sh
npm install
npm run typecheck
npm test
```

## Publish

### GitHub (GitHub Desktop)

This repository ships with a `.gitignore`, an MIT `LICENSE`, and a GitHub Actions workflow.

1. Open **GitHub Desktop** → **File** → **Add Local Repository…**
2. Choose the `super-planner-plugin` folder.
3. Click **Publish repository**, pick a name, and uncheck **Keep this code private** if you want it public.

### npm

Publishing to npm is optional. It lets other people install the plugin by package name instead of cloning the repository.

```sh
npm login
npm publish
```

`prepublishOnly` runs the typecheck and tests before the package is uploaded. After the first publish, bump `version` in `package.json` for each release.

## License

[MIT](LICENSE)
