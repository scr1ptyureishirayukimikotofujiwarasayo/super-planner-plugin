import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import plugin, {
  AGENT_IDS,
  expandPermissionResource,
  parseAgentMarkdown,
  type AgentDefinition,
} from "../src/index.ts";

async function loadDefinitions(): Promise<AgentDefinition[]> {
  return Promise.all(
    AGENT_IDS.map(async (id) => parseAgentMarkdown(id, await readFile(new URL(`../agents/${id}.md`, import.meta.url), "utf8"))),
  );
}

test("plugin declares the super-planner id and exports its agents", async () => {
  assert.equal(plugin.id, "super-planner");
  assert.deepEqual([...AGENT_IDS], ["analyse-plan", "idea-generation", "checklist"]);
});

test("bundled agent files parse with expected modes and permissions", async () => {
  const definitions = await loadDefinitions();
  const byId = Object.fromEntries(definitions.map((definition) => [definition.id, definition]));

  assert.equal(byId["analyse-plan"]?.mode, "all");
  assert.equal(byId["idea-generation"]?.mode, "subagent");
  assert.equal(byId["checklist"]?.mode, "subagent");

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
});

test("expandPermissionResource resolves home paths only for path actions", () => {
  assert.deepEqual(expandPermissionResource({ action: "edit", resource: "~/.opencode/plan/*.md", effect: "allow" }), {
    action: "edit",
    resource: join(homedir(), ".opencode", "plan", "*.md"),
    effect: "allow",
  });
  assert.deepEqual(expandPermissionResource({ action: "edit", resource: "~/.opencode/plan/*.txt", effect: "allow" }), {
    action: "edit",
    resource: join(homedir(), ".opencode", "plan", "*.txt"),
    effect: "allow",
  });
  assert.deepEqual(expandPermissionResource({ action: "subagent", resource: "~/*", effect: "deny" }), {
    action: "subagent",
    resource: "~/*",
    effect: "deny",
  });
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

test("setup registers all three agents through ctx.agent.transform", async () => {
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

  await plugin.setup({
    agent: {
      async transform(callback: (value: typeof editor) => void) {
        callback(editor);
        return { async dispose() {} };
      },
    },
  } as Parameters<typeof plugin.setup>[0]);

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
});
