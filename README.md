# Super Planner Plugin

A planning plugin for [OpenCode](https://opencode.ai) that never plans alone.

`analyse-plan` investigates the problem, asks an **idea-generation** subagent for fresh ideas, drafts a plan, and then hands the draft to a **checklist** subagent that looks for what is missing. Only then does it save the finished plan.

- **Read-only by design** — the agents never edit project files or run shell commands.
- **Two built-in reviewers** — one subagent adds ideas, the other checks the plan for gaps.
- **Zero configuration** — install the plugin and the three agents are registered automatically.
- **Model-agnostic** — agents use whatever model the parent session is using.
- **Session folders** — every planning session gets its own folder, `~/.opencode/plan/<session-id>/`, so plan files never scatter across the plan directory.

## Agents

| Agent | Mode | Role |
| --- | --- | --- |
| `analyse-plan` | `all` (primary or subagent) | Investigates the codebase, generates ideas, drafts the plan, acts on the checklist review, and saves the session's files in `~/.opencode/plan/<session-id>/`. |
| `idea-generation` | `subagent` | Brainstorms concrete ideas across safe, strong, and wild directions, with one top pick. |
| `checklist` | `subagent` | Reviews a draft plan and returns what it covers (`- [x]`) and what is still missing (`- [ ]`), ranked must / should / nice to have. |

### How a planning run works

1. **Investigate** — read files, search the codebase, and query read-only MCP tools for context.
2. **Generate ideas** — launch `idea-generation` with a self-contained brief; fold the strongest ideas into the plan.
3. **Draft the plan** — findings, assumptions, ideas, ordered steps, and risks.
4. **Check the plan** — launch `checklist` with the draft; add missing must-have items and anything else worth including.
5. **Save** — write the plan to `~/.opencode/plan/<session-id>/plan.md` (or `plan.txt`), keeping every other file for that session in the same folder.

`analyse-plan` may launch only these two subagents. Both subagents are read-only and cannot launch other agents.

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

Select the **analyse-plan** agent (or ask your primary agent to use it) and describe what you want planned. For example:

> Use analyse-plan to plan adding OAuth login to this app.

The agent will investigate, generate ideas, review its own draft with the checklist subagent, and save the finished plan to `~/.opencode/plan/<session-id>/plan.md`. All files for that session stay together in its folder; nothing is written directly in `~/.opencode/plan/`. The reply names the folder and includes:

- **Findings** — what matters, with file paths and line references
- **Assumptions** — anything unverified
- **Ideas** — the strongest generated ideas, marked adopted or not
- **Checklist review** — gaps flagged by the checklist and how they were handled
- **Plan** — numbered, concrete steps
- **Risks / open questions** — only when real ones exist

## Permissions

The plugin registers the agents with the same rules they use as Markdown agents:

- `analyse-plan` denies edits everywhere except files inside a session folder (`~/.opencode/plan/*/*`), and denies shell commands, image generation, UI tools, and all subagents except `idea-generation` and `checklist`. It cannot write directly in `~/.opencode/plan/`.
- `idea-generation` and `checklist` deny edits, shell commands, subagents, image generation, and UI tools. They can read files and search the web.

OpenCode's built-in permission defaults still apply on top of these rules.

## Project layout

```text
agents/
  analyse-plan.md      # primary planner, orchestrates the subagents
  idea-generation.md   # idea subagent
  checklist.md         # checklist-review subagent
src/
  index.ts             # plugin entry point; registers agents and injects the session folder
test/
  index.test.ts        # parser, permissions, session-folder, and registration tests
```

Agent prompts and permissions live in the `agents/*.md` files. The plugin reads and registers them when it loads, so you can edit those files to tune the agents, then reload OpenCode.

The plugin also adds a short system note to `analyse-plan` sessions naming that session's folder, `~/.opencode/plan/<session-id>/`, so the planner always knows where its files belong. Without the plugin, the Markdown agent reads the session ID itself when it can and falls back to a topic slug.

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
