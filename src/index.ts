import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Plugin } from "@opencode/plugin";
import { parse } from "yaml";

/** Agents shipped by the Super Planner plugin, in registration order. */
export const AGENT_IDS = [
  "analyse-plan",
  "idea-generation",
  "checklist",
  "os-coder",
  "coding-rules-maker",
  "error-checker",
  "code-writer",
] as const;

export type AgentId = (typeof AGENT_IDS)[number];

export type AgentMode = "primary" | "subagent" | "all";
export type PermissionEffect = "allow" | "ask" | "deny";

export interface PermissionRule {
  action: string;
  resource: string;
  effect: PermissionEffect;
}

export interface AgentDefinition {
  id: AgentId;
  description: string;
  mode: AgentMode;
  color?: string;
  permissions: PermissionRule[];
  system: string;
}

const MODES: readonly AgentMode[] = ["primary", "subagent", "all"];
const EFFECTS: readonly PermissionEffect[] = ["allow", "ask", "deny"];

/** Actions whose `~` / `$HOME` resources OpenCode resolves against the home directory. */
const HOME_SCOPED_ACTIONS = new Set(["read", "edit", "external_directory"]);

function fail(message: string): never {
  throw new Error(`[super-planner] ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePermissionRule(value: unknown, file: string): PermissionRule {
  if (!isRecord(value)) fail(`${file}: each permission must be an object`);
  const { action, resource, effect } = value;
  if (typeof action !== "string" || action.length === 0) fail(`${file}: permission "action" must be a non-empty string`);
  if (typeof resource !== "string" || resource.length === 0) fail(`${file}: permission "resource" must be a non-empty string`);
  if (typeof effect !== "string" || !EFFECTS.includes(effect as PermissionEffect)) {
    fail(`${file}: permission "effect" must be one of ${EFFECTS.join(", ")}`);
  }
  return { action, resource, effect: effect as PermissionEffect };
}

/**
 * Parse one bundled Markdown agent file: YAML frontmatter plus the system prompt body.
 * Throws a clear error when the file is malformed so a broken install fails loudly.
 */
export function parseAgentMarkdown(id: AgentId, source: string): AgentDefinition {
  const file = `agents/${id}.md`;
  const normalized = source.replace(/^\uFEFF/, "");
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) fail(`${file}: expected YAML frontmatter delimited by ---`);

  const frontmatter = match[1];
  const body = match[2];
  if (frontmatter === undefined || body === undefined) fail(`${file}: expected YAML frontmatter and a prompt body`);

  let meta: unknown;
  try {
    meta = parse(frontmatter);
  } catch (error) {
    fail(`${file}: invalid YAML frontmatter (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!isRecord(meta)) fail(`${file}: frontmatter must be a YAML mapping`);

  const { description, mode, color, permissions } = meta;
  if (typeof description !== "string" || description.trim().length === 0) {
    fail(`${file}: "description" must be a non-empty string`);
  }
  if (typeof mode !== "string" || !MODES.includes(mode as AgentMode)) {
    fail(`${file}: "mode" must be one of ${MODES.join(", ")}`);
  }
  if (color !== undefined && (typeof color !== "string" || color.length === 0)) {
    fail(`${file}: "color" must be a non-empty string when present`);
  }

  let rules: PermissionRule[] = [];
  if (permissions !== undefined) {
    if (!Array.isArray(permissions)) fail(`${file}: "permissions" must be a list`);
    rules = permissions.map((rule) => parsePermissionRule(rule, file));
  }

  const system = body.trim();
  if (system.length === 0) fail(`${file}: system prompt body must not be empty`);

  return { id, description, mode: mode as AgentMode, color, permissions: rules, system };
}

/** Resolve `~` and `$HOME` prefixes for rules that act on paths, mirroring OpenCode config loading. */
export function expandPermissionResource(rule: PermissionRule): PermissionRule {
  if (!HOME_SCOPED_ACTIONS.has(rule.action)) return rule;

  const home = homedir();
  const resource = rule.resource;

  if (resource === "~" || resource === "$HOME") return { ...rule, resource: home };
  if (resource.startsWith("~/") || resource.startsWith("~\\")) {
    return { ...rule, resource: join(home, resource.slice(2)) };
  }
  if (resource.startsWith("$HOME/") || resource.startsWith("$HOME\\")) {
    return { ...rule, resource: join(home, resource.slice(6)) };
  }
  return rule;
}

async function loadAgent(id: AgentId): Promise<AgentDefinition> {
  const url = new URL(`../agents/${id}.md`, import.meta.url);
  return parseAgentMarkdown(id, await readFile(url, "utf8"));
}

/** Folder that holds every file for one planning session. */
export function sessionPlanDirectory(sessionID: string): string {
  return join(homedir(), ".opencode", "plan", sessionID);
}

/** Per-request system note that tells analyse-plan where its session folder is. */
export const SESSION_FOLDER_INSTRUCTION = (sessionID: string): string =>
  [
    `Super Planner session folder: ${sessionPlanDirectory(sessionID)}`,
    "Keep every file for this planning session in that folder, starting with plan.md (or plan.txt when plain text is requested).",
    "Do not write plan files directly in ~/.opencode/plan/.",
  ].join("\n");

/** Folder that holds every rules and review file for one OS-coder session. */
export function sessionCodingDirectory(sessionID: string): string {
  return join(homedir(), ".opencode", "os-coder", sessionID);
}

/** Per-request system note that tells OS-coder where its coding session folder is. */
export const CODING_SESSION_INSTRUCTION = (sessionID: string): string =>
  [
    `OS-coder session folder: ${sessionCodingDirectory(sessionID)}`,
    `coding-rules-maker must save the coding rules to ${join(sessionCodingDirectory(sessionID), "coding-rules.md")}.`,
    "Keep every file for this coding session in that folder and do not scatter session files elsewhere.",
  ].join("\n");

/**
 * Super Planner registers seven agents in OpenCode:
 * Planning:
 * - `analyse-plan` (mode: all) plans investigations, delegating ideas and review to the two subagents.
 * - `idea-generation` (mode: subagent) brainstorms ideas for the plan.
 * - `checklist` (mode: subagent) checks the plan for gaps.
 * One-shot coding:
 * - `os-coder` (mode: primary) takes a coding task from brief to checked code in one run.
 * - `coding-rules-maker` (mode: subagent) writes the session's coding rules file.
 * - `code-writer` (mode: subagent) implements the code.
 * - `error-checker` (mode: subagent) checks the code against the rules file.
 */
export default Plugin.define({
  id: "super-planner",
  async setup(ctx) {
    const definitions = await Promise.all(AGENT_IDS.map(loadAgent));

    await ctx.agent.transform((editor) => {
      for (const definition of definitions) {
        editor.update(definition.id, (agent) => {
          agent.description = definition.description;
          agent.mode = definition.mode;
          agent.system = definition.system;
          agent.hidden = false;
          if (definition.color !== undefined) agent.color = definition.color;
          // Keep OpenCode's default allow rules and append the agent's own rules,
          // matching how Markdown agents merge with global configuration.
          agent.permissions = [...agent.permissions, ...definition.permissions.map(expandPermissionResource)];
        });
      }
    });

    // The orchestrators run in a session whose ID tells them which folder to use, so
    // name that folder on every model call instead of relying on the model to discover it.
    await ctx.session.hook("context", (event) => {
      if (event.agent === "analyse-plan") {
        event.system.push({ type: "text", text: SESSION_FOLDER_INSTRUCTION(event.sessionID) });
      } else if (event.agent === "os-coder") {
        event.system.push({ type: "text", text: CODING_SESSION_INSTRUCTION(event.sessionID) });
      }
    });
  },
});
