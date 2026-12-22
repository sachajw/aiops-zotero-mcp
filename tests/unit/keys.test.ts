import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ToolError } from "../../src/mcp/tool.js";
import { readTools } from "../../src/tools/read.js";
import { writeTools } from "../../src/tools/write.js";
import { atMostOne, exactlyOne, perKey, zItemKeys, zItemKeys20, zParentKeys } from "../../src/zotero/library.js";

const K = "ABCD2345";
const keys = (n: number) => Array.from({ length: n }, () => K);
const RULE = "Give item_key or item_keys, not both";
const messages = (parsed: { success: boolean; error?: { issues: Array<{ message: string }> } }) =>
  parsed.success ? [] : (parsed.error?.issues ?? []).map((i) => i.message);

describe("one item or many", () => {
  const pair = z.object(zItemKeys).superRefine(exactlyOne("item_key", "item_keys"));

  it("takes item_key or item_keys, never both or neither", () => {
    expect(pair.safeParse({ item_key: K }).success).toBe(true);
    expect(pair.safeParse({ item_keys: [K] }).success).toBe(true);
    expect(messages(pair.safeParse({}))).toEqual([RULE]);
    expect(messages(pair.safeParse({ item_key: K, item_keys: [K] }))).toEqual([RULE]);
    expect(pair.safeParse({ item_keys: [] }).success).toBe(false);
  });

  it("caps item_keys at 100, or at 20 with zItemKeys20", () => {
    expect(pair.safeParse({ item_keys: keys(100) }).success).toBe(true);
    expect(pair.safeParse({ item_keys: keys(101) }).success).toBe(false);
    const twenty = z.object(zItemKeys20).superRefine(exactlyOne("item_key", "item_keys"));
    expect(twenty.safeParse({ item_keys: keys(20) }).success).toBe(true);
    expect(twenty.safeParse({ item_keys: keys(21) }).success).toBe(false);
  });

  it("says the rule in the descriptions, since tools/list doesn't publish it", () => {
    const schema = z.toJSONSchema(pair, { io: "input" }) as { properties: Record<string, { description?: string }> };
    expect(schema.properties.item_key?.description).toBe("One item. Give this or item_keys, not both.");
    expect(schema.properties.item_keys?.description).toBe("Up to 100 items; the same call for each. Give this or item_key, not both.");
  });

  it("lets a note have neither parent field", () => {
    const parents = z.object(zParentKeys).superRefine(atMostOne("parent_item_key", "parent_item_keys"));
    expect(parents.safeParse({}).success).toBe(true);
    expect(parents.safeParse({ parent_item_key: K }).success).toBe(true);
    expect(parents.safeParse({ parent_item_keys: [K] }).success).toBe(true);
    expect(messages(parents.safeParse({ parent_item_key: K, parent_item_keys: [K] }))).toEqual(["Give parent_item_key or parent_item_keys, not both"]);
  });
});

describe("perKey", () => {
  it("returns one entry per key, in order", async () => {
    expect(await perKey(["B", "A"], async (key) => ({ key, n: key.length }), () => {})).toEqual([{ key: "B", n: 1 }, { key: "A", n: 1 }]);
  });

  it("turns what a key's read throws into an error entry, logging only unexpected errors", async () => {
    const logError = vi.fn();
    const out = await perKey(["A", "B", "C"], async (key) => {
      if (key === "B") throw new ToolError("no such item");
      if (key === "C") throw new Error("boom");
      return { key };
    }, logError);
    expect(out).toEqual([{ key: "A" }, { key: "B", error: "no such item" }, { key: "C", error: "boom" }]);
    expect(logError).toHaveBeenCalledOnce();
  });
});

const tool = (name: string) => {
  const found = [...readTools, ...writeTools].find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};

const ONE_OR_MANY = ["zotero_get_item", "zotero_get_annotations", "zotero_list_notes", "zotero_get_attachment", "zotero_update_item", "zotero_set_related"];

describe.each(ONE_OR_MANY)("%s", (name) => {
  it("accepts item_key or item_keys and refuses the rest", () => {
    expect(tool(name).input.safeParse({ item_key: K }).success).toBe(true);
    expect(tool(name).input.safeParse({ item_keys: [K] }).success).toBe(true);
    expect(messages(tool(name).input.safeParse({}))).toContain(RULE);
    expect(messages(tool(name).input.safeParse({ item_key: K, item_keys: [K] }))).toContain(RULE);
    expect(tool(name).input.safeParse({ item_key: K, extra: 1 }).success).toBe(false);
  });
});

it("zotero_add_note takes one parent, many parents, or none", () => {
  const input = tool("zotero_add_note").input;
  expect(input.safeParse({ text: "x" }).success).toBe(true);
  expect(input.safeParse({ text: "x", parent_item_key: K }).success).toBe(true);
  expect(input.safeParse({ text: "x", parent_item_keys: keys(100) }).success).toBe(true);
  expect(input.safeParse({ text: "x", parent_item_keys: keys(101) }).success).toBe(false);
  expect(messages(input.safeParse({ text: "x", parent_item_key: K, parent_item_keys: [K] }))).toContain("Give parent_item_key or parent_item_keys, not both");
  // Allowed by the schema; the tool refuses a parent together with collections.
  expect(input.safeParse({ text: "x", parent_item_keys: [K], collection_keys: [K] }).success).toBe(true);
});
