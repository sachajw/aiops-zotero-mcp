# Bulk selections, Part A: tools on many items — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The single-key MCP tools also take `item_keys` (or `parent_item_keys`) and do the same for every key, while every existing `item_key` call behaves exactly as today.

**Architecture:** Shared zod pieces in `src/zotero/library.ts` add the key pair and the either/or rule, plus a `perKey` helper that turns a read into one entry per key. Each tool branches once: the `item_key` path keeps its current code and output, the new path builds its own plan. Writes validate every key before the first change and save in one transaction with one undo label.

**Tech Stack:** TypeScript 6, zod 4.6.7, vitest 4.1.12; Zotero's JS API inside the plugin; mise for every command.

**Spec:** `docs/superpowers/specs/2026-12-22-bulk-selections-design.md`, sections 3 and 5. Part B (menu and window) gets its own plan once Part A has landed.

## Global Constraints

- Caps: `item_keys` and `parent_item_keys` take 1 to 100 keys; `zotero_get_item` takes 1 to 20.
- Exactly one of `item_key` / `item_keys` on `zotero_get_item`, `zotero_get_annotations`, `zotero_list_notes`, `zotero_get_attachment`, `zotero_update_item`, `zotero_set_related`. At most one of `parent_item_key` / `parent_item_keys` on `zotero_add_note`.
- Rule message: `Give item_key or item_keys, not both`, and `Give parent_item_key or parent_item_keys, not both`.
- Descriptions: `item_key` is `One item. Give this or item_keys, not both.`; `item_keys` is `Up to 100 items; the same call for each. Give this or item_key, not both.` (`Up to 20 items` for `zotero_get_item`); `parent_item_key` is `One parent item. Give this or parent_item_keys, not both.`; `parent_item_keys` is `Up to 100 parent items; the same note under each. Give this or parent_item_key, not both.`
- `tools/list` publishes both fields as optional, so the descriptions carry the rule; validation enforces it. No tool is added or removed: `tools/list` stays at 24.
- Duplicate keys are processed once, in order of first appearance.
- Reads: one entry per key in the order given; a key that can't be read gives `{ key, error }` with the message the single-key call throws.
- Writes: every key is validated before the first change; one bad key refuses the whole call. Saves inside a transaction use `save()`, never `saveTx()`.
- With `item_key`, output and messages are byte-for-byte today's.
- Summaries are one paragraph. Bulk summaries: `3 items, 1 not read`; `12 annotations on 3 items, 1 not read`; `5 notes on 3 items`; `3 attachments, 1 not read`; `Updated 3 items (5 field changes, creators replaced); 1 item already as asked`; `Updated related items of 3 items (3 linked, 1 unlinked)`; `Added 3 notes`. Omit the part after the comma or semicolon when it is zero.
- `zotero_get_fulltext` and `zotero_rename_attachment` are not touched.
- Commit format from `.cz.toml`: `<emoji> <LABEL>: <description>`. Stage files by explicit path. End the message with `Co-Authored-By: Claude Code <noreply@anthropic.com>`.
- Commands: `mise run check` (typecheck, lint, unit tests, build); `npx vitest run tests/unit/keys.test.ts`. Live tests: `fnox exec -c /Users/tvl/Documents/repos/tvl/aiops/aiops-zotero-mcp/fnox.toml -P shell -- npx vitest run tests/live/library.test.ts -t "many items at once"`. The token comes from fnox; a run that says `skipped` proves nothing.
- This session is pinned to the worktree `/Users/tvl/Documents/repos/tvl/aiops/aiops-zotero-mcp.feat-bulk-selections`: no git command may name the main checkout.
- Zotero here is 11.0. A Zotero API the plugin hasn't used is checked in the running app first and declared in `src/zotero/globals.d.ts`.

## Review Focus

1. `item_keys` with the same key twice: reads return one entry, writes change the item once. Task 2 and Task 3, live.
2. `zotero_update_item` where some items already have the value: only the others change, and the summary says so. Task 3, live.
3. `zotero_update_item` with `creators` on many items: every item's creator list is replaced, and the dry run shows each one's to-list. Task 3, live.
4. `zotero_add_note` with neither parent field: a standalone note still works. Task 5, live.
5. `zotero_set_related` where a listed key is in `remove`: refused like `add`. Task 4, live.

---

### Task 0: Checks in the running Zotero

**Files:** none. The results decide how Task 5 saves its notes and what Tasks 3 and 4 may claim about undo.

**Interfaces:** none.

- [ ] **Step 1: Confirm the debug bridge answers**

Call `mcp__zotero-dev__zotero_execute_js` with `return Zotero.version;`. Expected: a string starting with `11`.
If the call fails with "Cannot connect to Zotero RDP", ask the user to start or enable the MCP Bridge for Zotero plugin. Tasks 1 and 2 don't depend on this task and may start meanwhile; Task 3 waits for it.

- [ ] **Step 2: Check that several notes can be created in one transaction with no undo step**

Run with `mcp__zotero-dev__zotero_execute_js`:

```js
const snap = () => {
  try {
    return JSON.stringify(Zotero.UndoHistory.getUndoAction());
  } catch (error) {
    return `unprintable: ${error}`;
  }
};
const libraryID = Zotero.Libraries.userLibraryID;
const before = snap();
const parent = new Zotero.Item("book");
parent.libraryID = libraryID;
parent.setField("title", "aiops-mcp-check notes in one transaction");
await parent.saveTx();
const made = [];
await Zotero.DB.executeTransaction(async () => {
  for (let i = 1; i <= 2; i++) {
    const note = new Zotero.Item("note");
    note.libraryID = libraryID;
    note.parentKey = parent.key;
    note.setNote(`<p>check ${i}</p>`);
    await note.save();
    made.push(note.key);
  }
});
const reloaded = Zotero.Items.get(parent.getNotes()).map((n) => n.getNote());
const after = snap();
await Zotero.Items.trashTx([parent.id]);
return { made, reloaded, before, after };
```

Expected: `made` has two keys, `reloaded` is `["<p>check 1</p>", "<p>check 2</p>"]`, and `after` equals `before`.
Record the outcome. If any of that fails, Task 5 uses its fallback (Task 5, Step 4).

- [ ] **Step 3: Read how Edit → Undo labels a many-item edit and a related-items step**

Run with `mcp__zotero-dev__zotero_execute_js`:

```js
const snap = () => {
  try {
    return JSON.stringify(Zotero.UndoHistory.getUndoAction());
  } catch (error) {
    return `unprintable: ${error}`;
  }
};
const libraryID = Zotero.Libraries.userLibraryID;
const items = [];
for (let i = 1; i <= 3; i++) {
  const item = new Zotero.Item("book");
  item.libraryID = libraryID;
  item.setField("title", `aiops-mcp-check undo ${i}`);
  await item.saveTx();
  items.push(item);
}
await Zotero.DB.executeTransaction(async () => {
  Zotero.UndoHistory.stageAction("undo-action-edit-metadata", { count: 3 });
  for (const item of items) {
    item.setField("publisher", "Check Press");
    await item.save();
  }
});
const edit = snap();
await Zotero.DB.executeTransaction(async () => {
  Zotero.UndoHistory.stageAction("undo-action-add-related");
  for (const other of items.slice(1)) {
    items[0].addRelatedItem(other);
    other.addRelatedItem(items[0]);
    await items[0].save({ skipDateModifiedUpdate: true });
    await other.save({ skipDateModifiedUpdate: true });
  }
});
const related = snap();
await Zotero.Items.trashTx(items.map((i) => i.id));
return { edit, related };
```

Expected: `edit` is one action that names three items; `related` is one related-items action. Record both. This leaves two entries on the user's undo stack, as the live tests already do. If either reads wrongly, stop and tell the user before Tasks 3 and 4.

---

### Task 1: Key-pair schemas and `perKey`

**Files:**
- Modify: `src/zotero/library.ts` (after `zDryRun`; `zKeys` moves here from `src/tools/write.ts:23`)
- Modify: `src/tools/write.ts:23` (import `zKeys` from `library.js`)
- Test: `tests/unit/keys.test.ts`

**Interfaces:**
- Produces, all exported from `src/zotero/library.ts`:
  - `zKeys`: `z.array(zKey).min(1).max(100)`
  - `zItemKeys`, `zItemKeys20`, `zParentKeys`: `z.ZodRawShape` with the two fields and the descriptions from Global Constraints
  - `exactlyOne(a: string, b: string)` and `atMostOne(a: string, b: string)`: `(args: Record<string, unknown>, ctx: z.RefinementCtx) => void`. `exactlyOne` issues when both or neither are present; `atMostOne` only when both are. Message `Give ${a} or ${b}, not both`, path `[]`.
  - `perKey<T extends Record<string, unknown>>(keys: readonly string[], read: (key: string) => Promise<T>, logError: (error: unknown) => void): Promise<Array<T | { key: string; error: string }>>`

- [ ] **Step 1: Write the failing tests** in `tests/unit/keys.test.ts`

```ts
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ToolError } from "../../src/mcp/tool.js";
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/unit/keys.test.ts`
Expected: FAIL, the helpers not exported from `src/zotero/library.js`.

- [ ] **Step 3: Implement** the Interfaces block in `src/zotero/library.ts`, and make `src/tools/write.ts` import `zKeys` from it.

`perKey` runs the reads in parallel with `Promise.all`, which keeps the given order. It catches what a read throws: the entry becomes `{ key, error: message }`, and `logError` is called only when the error isn't a `ToolError`.

- [ ] **Step 4: Run them to see them pass**

Run: `npx vitest run tests/unit/keys.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add src/zotero/library.ts src/tools/write.ts tests/unit/keys.test.ts
mise exec -- git commit -m "✨ FEATURE: key-pair schemas and perKey for calls on many items" -m "What: zItemKeys, zItemKeys20, zParentKeys, exactlyOne, atMostOne and perKey in library.ts; zKeys moves there.
Why: the tools that take one item will also take item_keys (design 5.1 and 5.2).
How: zod publishes both key fields as optional, so the descriptions state the rule and a refinement enforces it." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Read tools take `item_keys`

**Files:**
- Modify: `src/tools/read.ts:172-183` (`getItemTool`), `:259-284` (`getAnnotations`), `:340-356` (`listNotes`), `:358-369` (`getAttachment`)
- Modify: `README.md:36`, `:38`, `:40`, `:41`; `docs/usage.md:182`, `:184`, `:186`, `:187`
- Test: `tests/unit/keys.test.ts`; `tests/live/library.test.ts` (new `describe("many items at once", …)` after `library management`, inside the outer describe)

**Interfaces:**
- Consumes: Task 1.
- Produces: the input `z.object({ ...zItemKeys20, library_id: zLibraryID }).superRefine(exactlyOne("item_key", "item_keys"))` for `zotero_get_item`, and the same with `zItemKeys` plus the tool's other fields for the other three. Two module-private functions in `read.ts`: `annotationRows(att: ZoteroAPI.Item): Array<Record<string, unknown>>` and `notesOf(item: ZoteroAPI.Item, includeTrashed: boolean): Array<{ key: string; dateModified: string; text: string }>`, the rows the single-key call returns today.

- [ ] **Step 1: Add the failing schema tests** to `tests/unit/keys.test.ts`

```ts
import { readTools } from "../../src/tools/read.js";
import { writeTools } from "../../src/tools/write.js";

const tool = (name: string) => {
  const found = [...readTools, ...writeTools].find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};

const READS = ["zotero_get_item", "zotero_get_annotations", "zotero_list_notes", "zotero_get_attachment"];

describe.each(READS)("%s", (name) => {
  it("accepts item_key or item_keys and refuses the rest", () => {
    expect(tool(name).input.safeParse({ item_key: K }).success).toBe(true);
    expect(tool(name).input.safeParse({ item_keys: [K] }).success).toBe(true);
    expect(messages(tool(name).input.safeParse({}))).toContain(RULE);
    expect(messages(tool(name).input.safeParse({ item_key: K, item_keys: [K] }))).toContain(RULE);
    expect(tool(name).input.safeParse({ item_key: K, extra: 1 }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/unit/keys.test.ts`
Expected: FAIL, `Unrecognized key` for `item_keys`.

- [ ] **Step 3: Write the failing live tests** in `tests/live/library.test.ts`

The `beforeAll` makes the fixtures with tools the installed build already has, and pushes each created top-level key to `created` so the outer `afterAll` trashes it.

```ts
describe("many items at once", () => {
  const KEY = /^[23456789ABCDEFGHIJKLMNPQRSTUVWXYZ]{8}$/;
  const NEVER_BOTH = ["zotero_get_item", "zotero_get_annotations", "zotero_list_notes", "zotero_get_attachment"];
  let bulk: string[] = [];
  let reportKey = "";
  let noteKey = "";
  let attKey = "";

  beforeAll(async () => {
    for (const title of ["One", "Two", "Target"]) {
      const r = await ok("zotero_create_item", { item_type: "book", fields: { title: `Bulk ${title} ${stamp}` } });
      bulk.push((r.data as { key: string }).key);
      created.push((r.data as { key: string }).key);
    }
    const report = await ok("zotero_create_item", { item_type: "report", fields: { title: `Bulk Report ${stamp}` } });
    reportKey = (report.data as { key: string }).key;
    created.push(reportKey);
    await ok("zotero_add_note", { parent_item_key: bulk[0], text: "Bulk child note" });
    noteKey = ((await ok("zotero_list_notes", { item_key: bulk[0] })).data as Array<{ key: string }>)[0].key;
    const path = join(fileDir, "bulk source.txt");
    writeFileSync(path, `Bulk ${stamp}`);
    attKey = ((await ok("zotero_add_file", { path, parent_item_key: bulk[0], title: "Bulk source" })).data as { key: string }).key;
  });

  it("reads several items at once, one entry per key", async () => {
    const [one, two, target] = bulk;
    const items = await ok("zotero_get_item", { item_keys: [one, "ZZZZZZZZ", two, one] });
    expect(items.text).toMatch(/^3 items, 1 not read\n\n/);
    expect(items.data).toEqual([expect.objectContaining({ key: one }), { key: "ZZZZZZZZ", error: expect.stringContaining("No item with key ZZZZZZZZ") }, expect.objectContaining({ key: two })]);

    const atts = await ok("zotero_get_attachment", { item_keys: [attKey, one] });
    expect(atts.text).toMatch(/^1 attachment, 1 not read\n\n/);
    expect(atts.data).toEqual([expect.objectContaining({ key: attKey, title: "Bulk source" }), { key: one, error: expect.stringContaining("not an attachment") }]);

    const anns = await ok("zotero_get_annotations", { item_keys: [one, noteKey] });
    expect(anns.text).toMatch(/^0 annotations on 1 item, 1 not read\n\n/);
    expect(anns.data).toEqual([{ key: one, annotations: [] }, { key: noteKey, error: expect.stringContaining("not an item with attachments") }]);

    const notes = await ok("zotero_list_notes", { item_keys: [one, target] });
    expect(notes.text).toMatch(/^1 note on 2 items\n\n/);
    expect(notes.data).toEqual([{ key: one, notes: [expect.objectContaining({ text: "Bulk child note" })] }, { key: target, notes: [] }]);
  });

  it("gives item_key or item_keys, never both", async () => {
    for (const name of NEVER_BOTH) {
      for (const args of [{}, { item_key: bulk[0], item_keys: bulk[1] }]) {
        const r = await tool(name, args);
        expect(r.isError).toBe(true);
        expect(r.text).toMatch(/Give item_key or item_keys, not both/);
      }
    }
    const tooMany = await tool("zotero_get_item", { item_keys: Array.from({ length: 21 }, () => bulk[0]) });
    expect(tooMany.isError).toBe(true);
  });
});
```

- [ ] **Step 4: Run the live tests to see them fail**

Run: the live command from Global Constraints.
Expected: FAIL. Each new call answers `Unrecognized key "item_keys"`, because the installed build predates this plan.

- [ ] **Step 5: Implement** the four tools.

Each `run` starts `if (!args.item_keys) { …today's code, unchanged… }`. The new path dedupes with `[...new Set(args.item_keys)]`, calls `perKey` with `(e) => Zotero.logError(e)`, and builds its entries and summary:
- `zotero_get_item`: the entry is `itemDetail(getItem(libraryID, key))`.
- `zotero_get_attachment`: the entry is `attachmentView(att)`; a non-attachment throws today's message.
- `zotero_get_annotations`: `{ key, annotations }` from `annotationRows` over the item's attachments. No attachments gives `[]`. A note or annotation throws today's `not an item with attachments`.
- `zotero_list_notes`: `{ key, notes }` from `notesOf`; a non-regular item throws today's message.

The single-key paths call the same two new functions, so the rows can't drift.

- [ ] **Step 6: Update the docs**

README, replace four rows:
- `| \`zotero_get_item\` | All fields, creators, tags, collections, related items, attachments (and whether each file exists), notes: for one item, or for each of up to 20 given as \`item_keys\` |`
- `| \`zotero_get_attachment\` | One attachment's file details, or of each of up to 100 given as \`item_keys\` |`
- `| \`zotero_get_annotations\` | Highlights and notes made in Zotero's reader, for one item or for each of up to 100 given as \`item_keys\` |`
- `| \`zotero_list_notes\` | An item's notes as plain text, for one item or for each of up to 100 given as \`item_keys\` |`

`docs/usage.md` §5, replace four cells:
- `zotero_get_item`: `` `item_key`\* \| `item_keys`\* (up to 20) ``
- `zotero_get_attachment`: `` `item_key`\* \| `item_keys`\* (up to 100) ``
- `zotero_get_annotations`: `` `item_key`\* (attachment, or parent item) \| `item_keys`\* (up to 100) ``
- `zotero_list_notes`: `` `item_key`\* \| `item_keys`\* (up to 100), `include_trashed` [false] ``

Add this paragraph under the two tables, before the creators line: "Give `item_key` or `item_keys`, never both. With `item_keys`, reads return one entry per key in the order given, and a key that can't be read has an `error` instead. Writes do the same for every key, all or nothing."

- [ ] **Step 7: Run unit tests and the check**

Run: `npx vitest run tests/unit/keys.test.ts` then `mise run check`
Expected: unit PASS, 10 tests; check green.

- [ ] **Step 8: Commit**

```bash
git add src/tools/read.ts tests/unit/keys.test.ts tests/live/library.test.ts README.md docs/usage.md
mise exec -- git commit -m "✨ FEATURE: read tools take item_keys, one entry per key" -m "What: zotero_get_item (up to 20), zotero_get_annotations, zotero_list_notes and zotero_get_attachment also take item_keys.
Why: design 5.2: one call for many items instead of one per key.
How: item_key keeps today's code and output; the new path returns one entry per key, with an error entry for a key that can't be read." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: `zotero_update_item` takes `item_keys`

**Files:**
- Modify: `src/tools/write.ts:219-250`
- Modify: `README.md:45`, `docs/usage.md:197`
- Test: `tests/unit/keys.test.ts`, `tests/live/library.test.ts`

**Interfaces:**
- Consumes: `zItemKeys`, `exactlyOne` (Task 1); Task 0, Step 3 for what may be said about undo.
- Produces: the input `z.object({ ...zItemKeys, fields, creators, dry_run, library_id }).superRefine(exactlyOne("item_key", "item_keys"))`. With `item_keys`, `data` is `{ items: Array<{ key: string; changes: Array<{ field: string; from: string; to: string }>; creators?: { from: unknown[]; to: unknown[] } }>, unchanged: string[] }`: every key in order under `items`, and under `unchanged` the keys with nothing to change.

- [ ] **Step 1: Extend the schema tests**

In `tests/unit/keys.test.ts` the list `READS` becomes `ONE_OR_MANY` and gains `"zotero_update_item"`. In the live describe, `NEVER_BOTH` gains `"zotero_update_item"`.

- [ ] **Step 2: Write the failing live test** in `many items at once`

```ts
it("updates several items at once, or none", async () => {
  const [one, two, target] = bulk;
  const dry = await ok("zotero_update_item", { item_keys: [one, two], fields: { publisher: "Bulk Press" }, dry_run: true });
  expect(dry.text).toMatch(/^Dry run, nothing changed\. Would update 2 items\n\n/);
  expect(dry.data).toEqual({ items: [one, two].map((key) => ({ key, changes: [{ field: "publisher", from: "", to: "Bulk Press" }] })), unchanged: [] });

  const done = await ok("zotero_update_item", { item_keys: [one, two], fields: { publisher: "Bulk Press" } });
  expect(done.text).toMatch(/^Updated 2 items \(2 field changes\)\n\n/);

  // Some already as asked: only the rest change, and a repeated key counts once.
  const rest = await ok("zotero_update_item", { item_keys: [target, one, one], fields: { publisher: "Bulk Press" } });
  expect(rest.text).toMatch(/^Updated 1 item \(1 field changes\); 1 item already as asked\n\n/);
  expect((rest.data as { unchanged: string[] }).unchanged).toEqual([one]);
  const none = await ok("zotero_update_item", { item_keys: [one, two], fields: { publisher: "Bulk Press" } });
  expect(none.text).toMatch(/^Nothing to change on 2 items\n\n/);

  // An empty string clears the field on every item.
  const cleared = await ok("zotero_update_item", { item_keys: [one, two], fields: { publisher: "" } });
  expect(cleared.text).toMatch(/^Updated 2 items \(2 field changes\)\n\n/);

  // Creators are replaced on each item.
  const creators = await ok("zotero_update_item", { item_keys: [one, two], creators: [{ creator_type: "editor", name: "Bulk Editors" }], dry_run: true });
  expect((creators.data as { items: Array<{ creators: { to: unknown[] } }> }).items.map((i) => i.creators.to)).toEqual([
    [{ creatorType: "editor", name: "Bulk Editors" }],
    [{ creatorType: "editor", name: "Bulk Editors" }],
  ]);

  // One ineligible key refuses the whole call.
  const refused = await tool("zotero_update_item", { item_keys: [target, noteKey], fields: { publisher: "Never" } });
  expect(refused.isError).toBe(true);
  expect(refused.text).toMatch(/has no fields to update/);
  expect(((await ok("zotero_get_item", { item_key: target })).data as { publisher?: string }).publisher).toBe("Bulk Press");

  // A field an item type lacks names that item's key.
  const wrongField = await tool("zotero_update_item", { item_keys: [reportKey, one], fields: { journal: "x" } });
  expect(wrongField.text).toMatch(new RegExp(`^${reportKey}: Not fields of report: journal\\.`));
});
```

- [ ] **Step 3: See both fail**

Run: `npx vitest run tests/unit/keys.test.ts` and the live command.
Expected: unit FAIL (`Unrecognized key`); live FAIL on `updates several items at once`.

- [ ] **Step 4: Implement**

Keep the `item_key` path as it is. The new path dedupes the keys and fetches each item. For each item it refuses notes and annotations with today's message, and calls `validateItemData` with failures prefixed `${item.key}: `. It builds each item's `changes` and `creators` as the single-key path does. The items with a change or with `creators` are `changing`.
- Dry run: `dryRunResult(\`Would update ${count(changing.length, "item")}\`, plan)`.
- No `changing`: return `{ summary: \`Nothing to change on ${count(items.length, "item")}\`, data: plan }` without saving.
- Otherwise `saveAllOrNone(changing, { action: "undo-action-edit-metadata", args: { count: changing.length } }, …)`, then the summary from Global Constraints, with the total of all field changes.

- [ ] **Step 5: Update the docs**

README row: `` | `zotero_create_item` / `zotero_update_item` | Regular items; field names and creator types checked against Zotero's schema. `zotero_update_item` also changes up to 100 `item_keys` the same way, all or nothing | ``

`docs/usage.md` cell: `` `item_key`\* \| `item_keys`\* (up to 100, the same change on each), `fields` (empty string clears), `creators` (replaces all) ``

- [ ] **Step 6: Run unit tests and the check**

Run: `npx vitest run tests/unit/keys.test.ts` then `mise run check`
Expected: unit PASS, 11 tests; check green.

- [ ] **Step 7: Commit**

```bash
git add src/tools/write.ts tests/unit/keys.test.ts tests/live/library.test.ts README.md docs/usage.md
mise exec -- git commit -m "✨ FEATURE: zotero_update_item takes item_keys, all or nothing" -m "What: the same fields and creators on up to 100 items, in one undo step.
Why: design 5.3.
How: every key is validated first; items that already match are reported and not saved." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: `zotero_set_related` takes `item_keys`

**Files:**
- Modify: `src/tools/write.ts` (`setRelated`)
- Modify: `README.md:50`, `docs/usage.md:203`
- Test: `tests/unit/keys.test.ts`, `tests/live/library.test.ts`

**Interfaces:**
- Consumes: Task 1; Task 0, Step 3 for what may be said about undo.
- Produces: the input `z.object({ ...zItemKeys, add, remove, dry_run, library_id }).superRefine(exactlyOne("item_key", "item_keys"))`. With `item_keys`, `data` is `{ items: Array<{ item: string; add: string[]; remove: string[]; unchanged: string[] }> }`, one per key in order, with today's `KEY Title` strings. Dry run: `Would change related items of 2 items`.

- [ ] **Step 1: Extend the schema tests**: add `"zotero_set_related"` to `ONE_OR_MANY` and to `NEVER_BOTH`.

- [ ] **Step 2: Write the failing live test**

```ts
it("links and unlinks related items on several items at once", async () => {
  const [one, two, target] = bulk;
  const related = async (key: string) => ((await ok("zotero_get_item", { item_key: key })).data as { related: Array<{ key: string }> }).related.map((x) => x.key);
  const starts = (key: string) => expect.stringMatching(new RegExp(`^${key} `));

  const dry = await ok("zotero_set_related", { item_keys: [one, two], add: [target], dry_run: true });
  expect(dry.text).toMatch(/^Dry run, nothing changed\. Would change related items of 2 items\n\n/);
  expect(dry.data).toEqual({ items: [one, two].map((key) => ({ item: starts(key), add: [starts(target)], remove: [], unchanged: [] })) });

  const done = await ok("zotero_set_related", { item_keys: [one, two], add: [target] });
  expect(done.text).toMatch(/^Updated related items of 2 items \(2 linked, 0 unlinked\)\n\n/);
  expect(await related(one)).toEqual([target]);
  expect(await related(two)).toEqual([target]);
  expect((await related(target)).sort()).toEqual([one, two].sort());
  const again = await ok("zotero_set_related", { item_keys: [one, two], add: [target] });
  expect(again.text).toMatch(/^Nothing to change: the related items are already as asked\n\n/);

  // A listed key can't be a target, whichever side it's on.
  for (const args of [{ add: [target] }, { remove: [target] }]) {
    const self = await tool("zotero_set_related", { item_keys: [one, target], ...args });
    expect(self.isError).toBe(true);
    expect(self.text).toMatch(/itself/);
  }

  await ok("zotero_set_related", { item_keys: [one, two], remove: [target] });
  expect(await related(one)).toEqual([]);
  expect(await related(target)).toEqual([]);
});
```

- [ ] **Step 3: See both fail**

Run: `npx vitest run tests/unit/keys.test.ts` and the live command.
Expected: unit FAIL; live FAIL on `links and unlinks related items on several items`.

- [ ] **Step 4: Implement**

The keys are `[...new Set(args.item_keys)]`, or `[args.item_key]` on the single-key path; everything after that runs once for both. The self-relation check covers the listed keys, annotations are refused per item, and each item's plan comes from its own `relatedItems`. The paths differ only in what they return: the single-key path keeps today's `{ item, add, remove, unchanged }` and summaries; the new path wraps the per-item plans in `{ items }` and uses the Global Constraints summaries. One `undoable` step covers all items, labelled add-related if any link is added, else remove-related.

- [ ] **Step 5: Update the docs**

README row: `` | `zotero_set_related` | Link or unlink items in Zotero's Related section, both ways, as Zotero's Related box does. With `item_keys`, every listed item (up to 100) gets the same links | ``

`docs/usage.md` cell: `` `item_key`\* \| `item_keys`\* (up to 100, the same links on each), `add` [], `remove` [] (keys of items to link or unlink; both ways, same library) ``

- [ ] **Step 6: Run unit tests and the check**

Run: `npx vitest run tests/unit/keys.test.ts` then `mise run check`
Expected: unit PASS, 12 tests; check green.

- [ ] **Step 7: Commit**

```bash
git add src/tools/write.ts tests/unit/keys.test.ts tests/live/library.test.ts README.md docs/usage.md
mise exec -- git commit -m "✨ FEATURE: zotero_set_related takes item_keys" -m "What: the same links on up to 100 items, both ways, in one undo step.
Why: design 5.3.
How: one transaction and one undo label for the whole call; each item's plan shows what it adds or removes." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: `zotero_add_note` takes `parent_item_keys`

**Files:**
- Modify: `src/tools/write.ts` (`addNote`)
- Modify: `README.md:51`, `docs/usage.md:204`
- Test: `tests/unit/keys.test.ts`, `tests/live/library.test.ts`

**Interfaces:**
- Consumes: `zParentKeys`, `atMostOne` (Task 1); the outcome of Task 0, Step 2.
- Produces: the input `z.object({ text, format, ...zParentKeys, collection_keys, dry_run, library_id }).superRefine(atMostOne("parent_item_key", "parent_item_keys"))`. With `parent_item_keys`, a dry run's `data` is `{ parentKeys: string[]; collectionKeys: never[]; chars: number }`; a real call's is `{ parentKeys: string[]; noteKeys: string[]; chars: number }`. Dry run: `Would add 3 notes`.

- [ ] **Step 1: Add the failing schema test** to `tests/unit/keys.test.ts`

```ts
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
```

- [ ] **Step 2: Write the failing live test**

Add to the end of `gives item_key or item_keys, never both`:

```ts
const both = await tool("zotero_add_note", { text: "x", parent_item_key: bulk[0], parent_item_keys: bulk[1] });
expect(both.text).toMatch(/Give parent_item_key or parent_item_keys, not both/);
```

And a new test:

```ts
it("adds the same note under several parents, or none", async () => {
  const parents = bulk;
  const dry = await ok("zotero_add_note", { parent_item_keys: parents, text: "Shared note", dry_run: true });
  expect(dry.text).toMatch(/^Dry run, nothing changed\. Would add 3 notes\n\n/);
  expect(dry.data).toEqual({ parentKeys: parents, collectionKeys: [], chars: 11 });

  const done = await ok("zotero_add_note", { parent_item_keys: parents, text: "Shared note" });
  expect(done.text).toMatch(/^Added 3 notes\n\n/);
  expect(done.data).toEqual({ parentKeys: parents, noteKeys: [expect.stringMatching(KEY), expect.stringMatching(KEY), expect.stringMatching(KEY)], chars: 11 });
  for (const key of parents) {
    const notes = await ok("zotero_list_notes", { item_key: key });
    expect((notes.data as Array<{ text: string }>).map((n) => n.text)).toContain("Shared note");
  }

  // One ineligible parent refuses the whole call, and nothing is created.
  const mixed = await tool("zotero_add_note", { parent_item_keys: [reportKey, noteKey], text: "Never" });
  expect(mixed.isError).toBe(true);
  expect(mixed.text).toMatch(/notes go under regular items/);
  expect(((await ok("zotero_list_notes", { item_key: reportKey })).data as unknown[]).length).toBe(0);

  const withCollections = await tool("zotero_add_note", { parent_item_keys: [reportKey], collection_keys: [collectionKey], text: "Never" });
  expect(withCollections.text).toMatch(/can't be in collections/);

  // Neither parent field: still a standalone note.
  const standalone = await ok("zotero_add_note", { text: "Standalone bulk note" });
  const made = /^Added note (\w{8})\n\n/.exec(standalone.text)?.[1];
  expect(made).toMatch(KEY);
  if (made) created.push(made);
});
```

- [ ] **Step 3: See both fail**

Run: `npx vitest run tests/unit/keys.test.ts` and the live command.
Expected: unit FAIL; live FAIL on `adds the same note under several parents`.

- [ ] **Step 4: Implement**

The parent keys are `[...new Set(args.parent_item_keys)]`, `[args.parent_item_key]`, or `[]`. A non-empty list with `collection_keys` throws today's collections message. Each parent is fetched and must be a regular item, before anything is created. The single-key and standalone paths keep `saveTx()` and today's output.
The new path creates the notes inside one `Zotero.DB.executeTransaction` with `save()`, staging no undo action, and returns `Added ${count(noteKeys.length, "note")}`.
Fallback, only if Task 0, Step 2 failed: create them one by one with `saveTx()`. If one fails after others were made, throw `Added ${made.length} of ${parents.length} notes (${made.join(", ")}); then failed: ${message}`, because a caller must know what already changed.

- [ ] **Step 5: Update the docs**

README row: `` | `zotero_add_note` | Child or standalone note, from plain text or HTML. With `parent_item_keys`, the same note under each of up to 100 items | ``

`docs/usage.md` cell: `` `text`\*, `format` [`text`] \| `html`, `parent_item_key` \| `parent_item_keys` (up to 100, the same note under each), `collection_keys` ``

- [ ] **Step 6: Run unit tests and the check**

Run: `npx vitest run tests/unit/keys.test.ts` then `mise run check`
Expected: unit PASS, 13 tests; check green.

- [ ] **Step 7: Commit**

```bash
git add src/tools/write.ts tests/unit/keys.test.ts tests/live/library.test.ts README.md docs/usage.md
mise exec -- git commit -m "✨ FEATURE: zotero_add_note takes parent_item_keys" -m "What: the same note under each of up to 100 items, created together or not at all.
Why: design 5.3.
How: one transaction and no undo action, since creating notes isn't undoable in Zotero." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 6: Prove it in Zotero, then land Part A

**Files:**
- Modify as needed to fix what the live run finds, each fix its own commit.

**Interfaces:**
- Consumes: Tasks 0 to 5.

- [ ] **Step 1: Build and install the new build in Zotero**

Run: `mise run build`. Expected: `build/aiops-zotero-mcp-0.14.0.xpi`, whose `shasum -a 256` differs from `fbf7b2ffa999da3759306fe735ab0e086008b1ec61b5edc7bdad2de6f8bc20be`, the v0.14.0 build installed now.
Install it: with the debug bridge up, `mcp__zotero-dev__zotero_plugin_install` with the file's absolute path; otherwise the user does Tools → Plugins → ⋯ → Install Plugin From File.
Confirm: `shasum -a 256` of `~/Library/Application Support/Zotero/Profiles/*/extensions/aiops-zotero-mcp@sachajw.github.io.xpi` equals the new build's. The version number didn't change, so Zotero may keep the old file: if the installed hash is still `fbf7b2ff…`, ask the user to remove the plugin (Tools → Plugins → ⋯ → Remove) and install again, then confirm once more.

- [ ] **Step 2: Run the live tests**

Run: `fnox exec -c /Users/tvl/Documents/repos/tvl/aiops/aiops-zotero-mcp/fnox.toml -P shell -- mise run test:live`
Expected: `tests/live/library.test.ts` passed, including the five tests of `many items at once`. Its summary must say `passed`, not `skipped`. `assistant.test.ts` may skip: it needs model proxies.
A failure is fixed in the code or in the test, whichever is wrong, with a new commit, then this step again.

- [ ] **Step 3: Read the undo label of a many-item edit**

With the bridge up, run `mcp__zotero-dev__zotero_execute_js` with `return Zotero.UndoHistory.getUndoAction();` right after Step 2.
Expected: the top entry is an edit-metadata or related-items step made by the live run, and reads as one action. Record it. If it reads wrongly, stop and tell the user.

- [ ] **Step 4: Run the whole check**

Run: `mise run check`. Expected: green.

- [ ] **Step 5: Cut the release on the branch**

Run: `mise exec -- cz bump`. Expected: one commit `🚀 RELEASE: v0.15.0` and tag `v0.15.0`; `package.json`, `updates.json` and `CHANGELOG.md` updated.
Then `mise run build`. Expected: `build/aiops-zotero-mcp-0.15.0.xpi`.

- [ ] **Step 6: Show the user and get a go-ahead**

Show `git log --oneline main..HEAD` and the new `CHANGELOG.md` section. Pushing and releasing are outward-facing: the repo is public and installed copies update themselves. Do not continue until the user says so.

- [ ] **Step 7: Land**

Run: `wt merge --no-squash --no-remove main`. Squashing must stay off: `cz bump` and the changelog read the individual commits. The worktree stays for Part B.
Then `git push origin main --follow-tags`, then `gh release create v0.15.0 build/aiops-zotero-mcp-0.15.0.xpi --notes-file <the new CHANGELOG.md section, saved to a temp file>`.
If `wt merge` reports that a hook needs approval, stop and ask the user to run `wt config approvals add`.

- [ ] **Step 8: Confirm the outcome, not the proxy**

`gh release view v0.15.0 --json assets,url` lists the `.xpi`. `updates.json` on `origin/main` names that version and that asset URL. `git status` in the worktree is clean and `main` points at the release commit.
