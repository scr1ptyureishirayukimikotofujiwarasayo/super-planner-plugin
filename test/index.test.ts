import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import plugin, {
  AGENT_IDS,
  CODING_SESSION_INSTRUCTION,
  SESSION_FOLDER_INSTRUCTION,
  expandPermissionResource,
  parseAgentMarkdown,
  sessionCodingDirectory,
  sessionPlanDirectory,
  type AgentDefinition,
} from "../src/index.ts";

async function loadDefinitions(): Promise<AgentDefinition[]> {
  return Promise.all(
    AGENT_IDS.map(async (id) => parseAgentMarkdown(id, await readFile(new URL(`../agents/${id}.md`, import.meta.url), "utf8"))),
  );
}

test("plugin declares the super-planner id and exports its agents", async () => {
  assert.equal(plugin.id, "super-planner");
  assert.deepEqual([...AGENT_IDS], [
    "analyse-plan",
    "idea-generation",
    "checklist",
    "os-coder",
    "coding-rules-maker",
    "error-checker",
    "code-writer",
  ]);
});

test("bundled agent files parse with expected modes and permissions", async () => {
  const definitions = await loadDefinitions();
  const byId = Object.fromEntries(definitions.map((definition) => [definition.id, definition]));

  assert.equal(byId["analyse-plan"]?.mode, "all");
  assert.equal(byId["idea-generation"]?.mode, "subagent");
  assert.equal(byId["checklist"]?.mode, "subagent");
  assert.equal(byId["os-coder"]?.mode, "primary");
  assert.equal(byId["coding-rules-maker"]?.mode, "subagent");
  assert.equal(byId["error-checker"]?.mode, "subagent");
  assert.equal(byId["code-writer"]?.mode, "subagent");

  const editRules = byId["analyse-plan"]?.permissions.filter((rule) => rule.action === "edit") ?? [];
  assert.deepEqual(editRules, [
    { action: "edit", resource: "*", effect: "deny" },
    { action: "edit", resource: "~/.opencode/plan/*/*", effect: "allow" },
  ]);
  assert.deepEqual(
    byId["analyse-plan"]?.permissions.filter((rule) => rule.action === "external_directory"),
    [{ action: "external_directory", resource: "~/.opencode/plan/**", effect: "allow" }],
  );

  const subagents = byId["analyse-plan"]?.permissions.filter((rule) => rule.action === "subagent") ?? [];
  assert.deepEqual(
    subagents.map((rule) => [rule.resource, rule.effect]),
    [
      ["*", "deny"],
      ["idea-generation", "allow"],
      ["checklist", "allow"],
    ],
  );

  assert.ok(byId["analyse-plan"]?.system.includes("checklist"));
  assert.ok(byId["analyse-plan"]?.system.includes("idea-generation"));
  assert.ok(byId["analyse-plan"]?.system.includes("~/.opencode/plan/<session-id>/"));

  const osCoderSubagents = byId["os-coder"]?.permissions.filter((rule) => rule.action === "subagent") ?? [];
  assert.deepEqual(
    osCoderSubagents.map((rule) => [rule.resource, rule.effect]),
    [
      ["*", "deny"],
      ["coding-rules-maker", "allow"],
      ["code-writer", "allow"],
      ["error-checker", "allow"],
    ],
  );
  assert.deepEqual(byId["os-coder"]?.permissions.find((rule) => rule.action === "edit"), {
    action: "edit",
    resource: "*",
    effect: "deny",
  });
  assert.deepEqual(
    byId["coding-rules-maker"]?.permissions.filter((rule) => rule.action === "edit"),
    [
      { action: "edit", resource: "*", effect: "deny" },
      { action: "edit", resource: "~/.opencode/os-coder/*/coding-rules.md", effect: "allow" },
    ],
  );
  assert.deepEqual(
    byId["error-checker"]?.permissions.filter((rule) => rule.action === "edit"),
    [{ action: "edit", resource: "*", effect: "deny" }],
  );
  assert.deepEqual(
    byId["code-writer"]?.permissions.filter((rule) => rule.action === "edit"),
    [{ action: "edit", resource: "~/.opencode/os-coder/**", effect: "deny" }],
  );

  for (const id of ["os-coder", "coding-rules-maker", "error-checker", "code-writer"] as const) {
    assert.ok(byId[id]?.system.includes("coding-rules"), `${id} prompt should mention coding-rules`);
  }
  assert.ok(byId["os-coder"]?.system.includes("~/.opencode/os-coder/<session-id>/"));
});

test("expandPermissionResource resolves home paths only for path actions", () => {
  assert.deepEqual(expandPermissionResource({ action: "edit", resource: "~/.opencode/plan/*/*", effect: "allow" }), {
    action: "edit",
    resource: join(homedir(), ".opencode", "plan", "*", "*"),
    effect: "allow",
  });
  assert.deepEqual(expandPermissionResource({ action: "external_directory", resource: "~/.opencode/plan/**", effect: "allow" }), {
    action: "external_directory",
    resource: join(homedir(), ".opencode", "plan", "**"),
    effect: "allow",
  });
  assert.deepEqual(expandPermissionResource({ action: "subagent", resource: "~/*", effect: "deny" }), {
    action: "subagent",
    resource: "~/*",
    effect: "deny",
  });
});

test("each session gets its own folder under the plan directory", () => {
  const directory = sessionPlanDirectory("ses_abc123");
  assert.equal(directory, join(homedir(), ".opencode", "plan", "ses_abc123"));
  assert.match(SESSION_FOLDER_INSTRUCTION("ses_abc123"), /ses_abc123/);
  assert.match(SESSION_FOLDER_INSTRUCTION("ses_abc123"), /plan\.md/);
  assert.match(SESSION_FOLDER_INSTRUCTION("ses_abc123"), /Do not write plan files directly in ~\/\.opencode\/plan\//);
});

test("each coding session gets its own folder under the os-coder directory", () => {
  const directory = sessionCodingDirectory("ses_abc123");
  assert.equal(directory, join(homedir(), ".opencode", "os-coder", "ses_abc123"));
  const instruction = CODING_SESSION_INSTRUCTION("ses_abc123");
  assert.match(instruction, /ses_abc123/);
  assert.match(instruction, /coding-rules-maker/);
  assert.match(instruction, /coding-rules\.md/);
});

test("parseAgentMarkdown rejects malformed files", () => {
  assert.throws(() => parseAgentMarkdown("checklist", "no frontmatter"), /frontmatter/);
  assert.throws(
    () => parseAgentMarkdown("checklist", "---\ndescription: x\nmode: nope\n---\n\nBody"),
    /"mode" must be one of/,
  );
  assert.throws(
    () => parseAgentMarkdown("checklist", "---\ndescription: x\nmode: subagent\npermissions:\n  - action: edit\n---\n\nBody"),
    /"resource" must be a non-empty string/,
  );
});

test("setup registers agents and injects session folders for the orchestrators only", async () => {
  const definitions = await loadDefinitions();

  const agents = new Map<string, Record<string, unknown>>();
  const editor = {
    update(id: string, update: (agent: Record<string, unknown>) => void) {
      const agent = agents.get(id) ?? {
        id,
        name: id,
        request: { settings: {}, headers: {}, body: {} },
        mode: "primary",
        hidden: false,
        permissions: [{ action: "*", resource: "*", effect: "allow" }],
      };
      update(agent);
      agents.set(id, agent);
    },
  };

  type ContextEvent = { agent: string; sessionID: string; system: { type: "text"; text: string }[] };
  type ContextHook = (event: ContextEvent) => void;
  let contextHook: ContextHook | undefined;

  await plugin.setup({
    agent: {
      async transform(callback: (value: typeof editor) => void) {
        callback(editor);
        return { async dispose() {} };
      },
    },
    session: {
      async hook(name: string, callback: ContextHook) {
        assert.equal(name, "context");
        contextHook = callback;
        return { async dispose() {} };
      },
    },
  } as unknown as Parameters<typeof plugin.setup>[0]);

  assert.deepEqual([...agents.keys()].sort(), [...AGENT_IDS].sort());
  for (const definition of definitions) {
    const agent = agents.get(definition.id);
    assert.ok(agent, `missing agent ${definition.id}`);
    assert.equal(agent.mode, definition.mode);
    assert.equal(agent.system, definition.system);
    assert.equal(agent.description, definition.description);
    assert.equal(agent.color, definition.color);
    assert.equal(agent.hidden, false);
    assert.deepEqual(
      (agent.permissions as unknown[]).slice(1),
      definition.permissions.map(expandPermissionResource),
    );
  }

  assert.ok(contextHook, "expected a context hook to be registered");

  const plannerSystem: { type: "text"; text: string }[] = [];
  contextHook({ agent: "analyse-plan", sessionID: "ses_test123", system: plannerSystem });
  assert.deepEqual(plannerSystem, [
    { type: "text", text: SESSION_FOLDER_INSTRUCTION("ses_test123") },
  ]);

  const coderSystem: { type: "text"; text: string }[] = [];
  contextHook({ agent: "os-coder", sessionID: "ses_test123", system: coderSystem });
  assert.deepEqual(coderSystem, [
    { type: "text", text: CODING_SESSION_INSTRUCTION("ses_test123") },
  ]);

  const otherSystem: { type: "text"; text: string }[] = [];
  contextHook({ agent: "build", sessionID: "ses_test123", system: otherSystem });
  assert.deepEqual(otherSystem, []);
});
