# Bulk selections, Part B: Assistant on many items — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Assistant's item-menu actions (Summarise, Suggest tags, Suggest collection, Suggest related) run for every selected item, and one window shows the results to tick and apply.

**Architecture:** The per-item action moves out of the item-pane code into a shared `computeAction`, and the pane's per-item state gets a small store with listeners. A pure `runBatch` runs the actions a few at a time; a pure `planBulkApply` turns ticked boxes into tool calls. A new window module (`src/ui/bulk.ts` + an empty page) drives both and applies through the same `runTool` the pane uses.

**Tech Stack:** TypeScript 6, zod 4.6.7, vitest 4.1.12; Zotero's JS API and `openDialog` windows; mise for every command.

**Spec:** `docs/superpowers/specs/2026-12-22-bulk-selections-design.md`, section 6 (and section 4, "The item-pane section on a multi-selection"). Part A, the tools this plan applies with, shipped as v0.15.0.

## Global Constraints

- Menu items are enabled when no bulk run or apply is active, 1 to 100 items are selected, and at least one is eligible: not in the trash, a regular item or a top-level attachment; for collections also top-level, for related also a regular item. With one selected item this is today's rule and today's path runs unchanged (`revealSection()`, then `runAction`). The menu receives every selected item, child attachments and notes included (Zotero 11: `chrome/content/zotero/itemTree.js:1903`).
- Run: every eligible item, at most 3 requests in flight, with Stop. Settings are read once per run, and the library's tag list once.
- Ineligible items are skipped with one of these reasons: `in another library`, `in the trash`, `note`, `annotation`, `child attachment`, `a child item` (collections), `not a regular item` (related), `already running` (its pane state is `running`).
- One window, one run at a time; the menu stays disabled while a run or an apply is active. A new run while the window is open replaces its content.
- Each item's result is stored with `setState(item.id, result)`, the very same object the window keeps. An error is stored as the pane's error state. A stopped item's pane state is cleared.
- Window texts: title `Assistant: {Action} on {N} items` with Action `Summarise`, `Suggest tags`, `Suggest collection`, `Suggest related`. While running the status line is `{settled} of {total} done`, then ` · {n} failed` and ` · {n} skipped` when not zero. When finished: `{n} done`, then ` · {n} failed`, ` · {n} skipped`, ` · {n} stopped`, zero parts omitted; and `From {model} via {backend}.` once a result has arrived. While applying it reads `Applying…`.
- Rows, in selection order: Running `Running…`; Skipped `skipped: {reason}`; Error: the message; Stopped `Stopped`; Summary: the text and a ticked `Save as note` box; Tags: one box per tag, library tags ticked, new tags unticked and marked `(new tag)`; Collections: one box per path with its reason, the first ticked; Related: one box per item with its reason, none ticked. Nothing to suggest uses the pane's wording. Buttons: `Stop`, `Select all`, `Select none`, the apply button (`Save ticked as notes`, `Add ticked tags`, `Add to ticked`, `Link ticked`), `Discard`.
- Apply: a ticked item whose pane state is no longer the window's result object is left out and its row says `Skipped: handled in the item's pane`. Tags, collections and related: items ticked for the same set share one call (`zotero_set_tags`, `zotero_set_collections`, `zotero_set_related` with `item_keys`). Summaries: one `zotero_add_note` per item, under the item, or in a standalone attachment's collections. Calls run one after another, each a dry run first: a failed dry run gives `Nothing changed: {message}`, a failed real call `Failed: {message}`, otherwise `Added {n} tag(s).`, `Added to {n} collection(s).`, `Linked {n} related item(s).`, `Saved the summary as a note.` Each line is also written to the item's pane state.
- Closing the window during a run stops it; during an apply, the call in flight finishes and later calls are not sent. `unregisterAssistant()` does the same and closes the window.
- DOM is built with `el`, `button`, `checkbox` from `src/ui/dom.ts` only; no markup strings.
- `src/assistant/` stays free of Zotero: `batch.ts` must import nothing that touches `Zotero`, and unit tests import it with no `Zotero` global.
- On the single-item path, the pane and every tool behave exactly as before this branch.
- Commit format from `.cz.toml`: `<emoji> <LABEL>: <description>` (`📚 DOC`, not `📝 DOC`; `♻️  CHORE` with two spaces). Stage files by explicit path. End the message with `Co-Authored-By: Claude Code <noreply@anthropic.com>`.
- Commands: `mise run check`; `npx vitest run tests/unit/batch.test.ts`. This session is pinned to the worktree `/Users/tvl/Documents/repos/tvl/aiops/aiops-zotero-mcp.feat-bulk-assistant`: no git command may name another checkout, and no `git stash`.
- Zotero here is 11.0. Its debug bridge works; a first call now and then answers "Could not find Zotero console actor": retry once. Install a build with `mise run build` then the `zotero_plugin_install` tool, and confirm the installed file's hash equals the build's.

## Review Focus

1. An item deleted while its suggestion is being fetched: the run must carry on and the row show an error. Task 4, check in Zotero.
2. The menu while a run or an apply is active: disabled. Task 4 and Task 6, checks in Zotero.
3. Stop, and closing the window: finished results stay, running items are stopped, nothing else starts. Task 4, check in Zotero.
4. An item in the trash in the selection: a skipped row, no request for it. Task 4, check in Zotero.
5. The plugin stopped (reinstalled) during a run: the window closes and no further request is made. Task 6, check in Zotero.

---

### Task 0: Prepare verification (controller-run, no commits)

**Files:** none in the repo. Tooling lives in this plan's workspace, `.superpowers/sdd/2026-12-22-bulk-selections-assistant/` (git-ignored).

Zotero on this machine has no assistant backend, so the actions cannot run against a real model. A small local server answers like the model instead. It is registered in Zotero for the duration and removed in Task 7.

- [ ] **Step 1: Make fixtures in a throwaway collection**

`zotero_execute_js`: create collection `aiops-bulk-test <stamp>` with a subcollection `Target`; books `Bulk One` to `Bulk Eight` and `Bulk Target` in it; give `Bulk One` the tag `aiops-bulk-existing`; a child note under `Bulk One`; one more book `Bulk Trashed`, then `Zotero.Items.trashTx([its id])`. Save every key, and the subcollection's key, to the workspace file `fixtures.json`. Nothing is deleted: the fixtures are trashed in Task 7.

The checks spread over the books so that no check reads a book an earlier check changed: gate and pane checks use `Bulk One` and `Bulk Two`; apply checks use the books named in each row; `Bulk Six` is erased in Task 4 and `Bulk Seven` in Task 6. Where a check says an item is deleted, erase it with `Zotero.Items.erase([id])`: a trashed item still exists, and the plugin reads it without error.

- [ ] **Step 2: Write and start the stand-in model server**

`fake-model.mjs` in the workspace: a Node `http` server on `127.0.0.1:18765`. `POST /v1/messages` reads the JSON body and answers, after `FAKE_DELAY_MS` (default 300) ms, `{ id: "msg_canned", model: <body.model>, role: "assistant", content: [{ type: "text", text }], stop_reason: "end_turn" }` where `text` is:

- `JSON.stringify({ tags })` when `body.tools[0].name` is `propose_tags`;
- `JSON.stringify({ suggestions: list.map((key) => ({ key, reason: "canned" })) })` for `propose_collections` and for `propose_related`, each with its own list;
- otherwise `"Test summary.\n\n- First point\n- Second point"`.

`FAKE_TAGS` is a comma-separated list; `FAKE_COLLECTIONS` and `FAKE_RELATED` are comma-separated keys. `GET /stats` returns the number of requests received.

Run: `FAKE_TAGS=aiops-bulk-existing,aiops-bulk-new FAKE_COLLECTIONS=<Target key> FAKE_RELATED=<Bulk Target key>,<Bulk Four key> node fake-model.mjs &`, then `curl -s http://127.0.0.1:18765/stats`.
Expected: `{"requests":0}`.

- [ ] **Step 3: Register it in Zotero, keeping the original preferences**

`zotero_execute_js`:

```js
const P = "extensions.aiops-zotero-mcp.llm.";
const out = { backendsBefore: Zotero.Prefs.get(P + "backends", true), activeBefore: Zotero.Prefs.get(P + "activeProfile", true) };
Zotero.Prefs.set(P + "backends", JSON.stringify([{ name: "bulk-test", baseURL: "http://127.0.0.1:18765", auth: "bearer", models: { default: "canned", sonnet: "canned" } }]), true);
Zotero.Prefs.set(P + "activeProfile", "bulk-test", true);
return JSON.stringify(out);
```

Record `backendsBefore` and `activeBefore` in the workspace file `restore.json`. They are expected to be `[]` and `""`.

- [ ] **Step 4: Check that a multi-selection hides the Assistant section**

`zotero_execute_js`: in the main window's item tree, note the selected row indices; select two visible regular rows (`selection.select(i)`, then `selection.toggleSelect(j)`); after 500 ms read `document.querySelector('item-pane-custom-section[data-pane="assistant"]').hidden`; restore the earlier selection. Expected: `hidden` is `true`. If the tree isn't a library view with two regular rows, record "not checked" and move on.

- [ ] **Step 5: Baseline**

Run: `mise run check`. Expected: green, 144 tests in 17 files.

---

### Task 1: `runBatch`

**Files:**
- Create: `src/assistant/batch.ts`
- Test: `tests/unit/batch.test.ts`

**Interfaces:**
- Produces, exported from `src/assistant/batch.ts`:

```ts
export type BatchOutcome<T> =
  | { status: "done"; value: T }
  | { status: "error"; message: string }
  | { status: "skipped"; reason: string }
  | { status: "cancelled" };

export interface BatchJob<T> {
  /** When set, the job isn't run and comes back as skipped. */
  skip?: string;
  run(onCancel: (cancel: () => void) => void): Promise<T>;
}

export interface BatchOptions {
  /** At most this many jobs run at once; less than 1 counts as 1. */
  concurrency: number;
  /** Checked before a job starts. When true, the job isn't run and comes back as cancelled. */
  isCancelled(): boolean;
  /** After each job settles, skipped ones included, with how many have settled. */
  onProgress?(settled: number): void;
}

export async function runBatch<T>(jobs: readonly BatchJob<T>[], options: BatchOptions): Promise<BatchOutcome<T>[]>;
```

- A job that throws `CancelledError` (`src/assistant/transport.ts`) comes back as `{ status: "cancelled" }`; any other rejection as `{ status: "error", message }` with the error's message, or `String(error)` for a non-Error.

- [ ] **Step 1: Write the failing tests** in `tests/unit/batch.test.ts`

```ts
import { describe, expect, it, vi } from "vitest";
import { type BatchJob, runBatch } from "../../src/assistant/batch.js";
import { CancelledError } from "../../src/assistant/transport.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const never = () => new Promise<never>(() => {});

describe("runBatch", () => {
  it("never runs more jobs at once than the concurrency", async () => {
    let active = 0;
    let peak = 0;
    const jobs: BatchJob<number>[] = Array.from({ length: 7 }, (_, i) => ({
      run: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await sleep(5);
        active -= 1;
        return i;
      },
    }));
    const out = await runBatch(jobs, { concurrency: 3, isCancelled: () => false });
    expect(peak).toBeLessThanOrEqual(3);
    expect(out.map((o) => (o.status === "done" ? o.value : o.status))).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("returns one outcome per job, in job order, however long each takes", async () => {
    const out = await runBatch([30, 10, 20].map((ms) => ({ run: () => sleep(ms).then(() => ms) })), { concurrency: 3, isCancelled: () => false });
    expect(out).toEqual([{ status: "done", value: 30 }, { status: "done", value: 10 }, { status: "done", value: 20 }]);
  });

  it("skips a job that carries a reason, without running it", async () => {
    const run = vi.fn(async () => "ran");
    const out = await runBatch([{ skip: "in the trash", run }, { run }], { concurrency: 1, isCancelled: () => false });
    expect(out).toEqual([{ status: "skipped", reason: "in the trash" }, { status: "done", value: "ran" }]);
    expect(run).toHaveBeenCalledOnce();
  });

  it("turns a rejection into an error entry and a CancelledError into cancelled", async () => {
    const out = await runBatch(
      [{ run: () => Promise.reject(new Error("boom")) }, { run: () => Promise.reject(new CancelledError()) }, { run: () => Promise.reject("plain") }],
      { concurrency: 2, isCancelled: () => false },
    );
    expect(out).toEqual([{ status: "error", message: "boom" }, { status: "cancelled" }, { status: "error", message: "plain" }]);
  });

  it("starts no job once isCancelled() is true", async () => {
    let cancelled = false;
    const late = vi.fn(async () => "late");
    const out = await runBatch(
      [{ run: async () => { cancelled = true; return "first"; } }, { run: late }, { run: late }],
      { concurrency: 1, isCancelled: () => cancelled },
    );
    expect(out).toEqual([{ status: "done", value: "first" }, { status: "cancelled" }, { status: "cancelled" }]);
    expect(late).not.toHaveBeenCalled();
  });

  it("reports progress after each job settles and handles no jobs", async () => {
    const onProgress = vi.fn();
    await runBatch([], { concurrency: 3, isCancelled: () => false, onProgress });
    expect(onProgress).not.toHaveBeenCalled();
    const out = await runBatch([{ skip: "x", run: () => never() }, { run: () => sleep(1).then(() => 1) }], { concurrency: 2, isCancelled: () => false, onProgress });
    expect(onProgress.mock.calls.map((call) => call[0])).toEqual([1, 2]);
    expect(out.map((o) => o.status)).toEqual(["skipped", "done"]);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/unit/batch.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `runBatch`** as the Interfaces block says. Start the next job whenever one settles; call `onProgress` from inside a `finally` per job.

- [ ] **Step 4: Run them to see them pass**

Run: `npx vitest run tests/unit/batch.test.ts`. Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add src/assistant/batch.ts tests/unit/batch.test.ts
mise exec -- git commit -m "✨ FEATURE: runBatch runs jobs a few at a time, with skip and cancel" -m "What: a pure helper that runs jobs with bounded concurrency and reports one outcome per job.
Why: the Assistant's bulk run (design 6.2) needs it; the UI layer has no unit tests, so it lives where unit tests reach.
How: outcomes in job order; a job that throws CancelledError is cancelled; isCancelled is checked before each start." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: `planBulkApply`

**Files:**
- Modify: `src/assistant/batch.ts`
- Test: `tests/unit/batch.test.ts`

**Interfaces:**
- Produces, added to `src/assistant/batch.ts`:

```ts
export type BulkKind = "summary" | "tags" | "collections" | "related";

export interface Ticked {
  itemID: number;
  key: string;
  /** Summary: the note's text. */
  note?: string;
  /** Tags, collections, related: what is ticked. */
  add?: string[];
  /** Summary for a standalone attachment: the collections the note goes in. */
  standaloneIn?: string[];
}

export interface PlannedCall {
  tool: string;
  args: Record<string, unknown>;
  /** The items a result line is written for. */
  itemIDs: number[];
  /** The line shown in the window and the item's pane when the call succeeds. */
  done: string;
}

export function planBulkApply(kind: BulkKind, libraryID: number, ticked: readonly Ticked[]): PlannedCall[];
```

- Summary: one `zotero_add_note` per item that has a `note`, in order. Args `{ text, collection_keys: standaloneIn, library_id }` when `standaloneIn` is a non-empty list, else `{ text, parent_item_key: key, library_id }`. Done line `Saved the summary as a note.`
- Tags, collections, related: only items with a non-empty `add`. Items whose sorted, de-duplicated `add` is the same set share one call, in order of first appearance. Args `{ item_keys, add: sorted unique set, library_id }`. Tools and lines: `zotero_set_tags` / `Added {n} tag(s).`, `zotero_set_collections` / `Added to {n} collection(s).`, `zotero_set_related` / `Linked {n} related item(s).`

- [ ] **Step 1: Write the failing tests**, appended to `tests/unit/batch.test.ts` (add `planBulkApply` to the file's existing import)

```ts
describe("planBulkApply", () => {
  it("saves each ticked summary as its own note, under the item or in a standalone attachment's collections", () => {
    const calls = planBulkApply("summary", 1, [
      { itemID: 11, key: "ABCD2345", note: "One" },
      { itemID: 12, key: "EFGH5678", note: "Two", standaloneIn: ["WXYZ2345"] },
      { itemID: 13, key: "JKLM5678" },
    ]);
    expect(calls).toEqual([
      { tool: "zotero_add_note", args: { text: "One", parent_item_key: "ABCD2345", library_id: 1 }, itemIDs: [11], done: "Saved the summary as a note." },
      { tool: "zotero_add_note", args: { text: "Two", collection_keys: ["WXYZ2345"], library_id: 1 }, itemIDs: [12], done: "Saved the summary as a note." },
    ]);
  });

  it("gives items ticked for the same set one call, and leaves out items with nothing ticked", () => {
    const calls = planBulkApply("tags", 1, [
      { itemID: 11, key: "ABCD2345", add: ["b", "a"] },
      { itemID: 12, key: "EFGH5678", add: ["a", "b", "a"] },
      { itemID: 13, key: "JKLM5678", add: [] },
      { itemID: 14, key: "NPQR5678", add: ["c"] },
    ]);
    expect(calls).toEqual([
      { tool: "zotero_set_tags", args: { item_keys: ["ABCD2345", "EFGH5678"], add: ["a", "b"], library_id: 1 }, itemIDs: [11, 12], done: "Added 2 tag(s)." },
      { tool: "zotero_set_tags", args: { item_keys: ["NPQR5678"], add: ["c"], library_id: 1 }, itemIDs: [14], done: "Added 1 tag(s)." },
    ]);
  });

  it("uses the right tool and line for collections and related items", () => {
    expect(planBulkApply("collections", 1, [{ itemID: 11, key: "ABCD2345", add: ["WXYZ2345"] }])).toEqual([
      { tool: "zotero_set_collections", args: { item_keys: ["ABCD2345"], add: ["WXYZ2345"], library_id: 1 }, itemIDs: [11], done: "Added to 1 collection(s)." },
    ]);
    expect(planBulkApply("related", 1, [{ itemID: 11, key: "ABCD2345", add: ["JKLM5678", "NPQR5678"] }])).toEqual([
      { tool: "zotero_set_related", args: { item_keys: ["ABCD2345"], add: ["JKLM5678", "NPQR5678"], library_id: 1 }, itemIDs: [11], done: "Linked 2 related item(s)." },
    ]);
  });

  it("plans nothing when nothing is ticked", () => {
    expect(planBulkApply("tags", 1, [{ itemID: 11, key: "ABCD2345", add: [] }])).toEqual([]);
    expect(planBulkApply("summary", 1, [{ itemID: 11, key: "ABCD2345" }])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/unit/batch.test.ts`. Expected: FAIL, `planBulkApply` not a function.

- [ ] **Step 3: Implement `planBulkApply`** as the Interfaces block says.

- [ ] **Step 4: Run them to see them pass**

Run: `npx vitest run tests/unit/batch.test.ts`. Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add src/assistant/batch.ts tests/unit/batch.test.ts
mise exec -- git commit -m "✨ FEATURE: planBulkApply turns ticked suggestions into tool calls" -m "What: a pure function that groups ticked items into zotero_set_tags, zotero_set_collections, zotero_set_related and zotero_add_note calls.
Why: the review window applies through the write tools (design 6.5); items ticked for the same set share one call and one undo step.
How: summaries one call per item; the other kinds one call per distinct ticked set." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Share the single-item action and its state

**Files:**
- Create: `src/ui/state.ts`, `src/ui/actions.ts`
- Modify: `src/ui/assistant.ts`
- Test: none in the repo (`src/ui/` touches Zotero and isn't unit-tested); the controller checks it in Zotero.

**Interfaces:**
- Produces, `src/ui/state.ts`: `PaneState` (moved as it is), `states: Map<number, PaneState>`, `onStateChange(listener: (itemID: number) => void): () => void`, `setState(itemID: number, state: PaneState): void` (stores, then calls every listener), `deleteState(itemID: number): void` (deletes, then calls every listener when something was deleted).
- Produces, `src/ui/actions.ts`: `ActionKind`, `RUNNING_LABEL`, `eligible`, all moved as they are; and:

```ts
export type ActionResult =
  | { status: "summary"; note: string; model: string; backend: string }
  | { status: "tags"; proposal: TagProposal; model: string; backend: string }
  | { status: "collections"; suggestions: CollectionSuggestion[]; model: string; backend: string }
  | { status: "related"; suggestions: RelatedSuggestion[]; model: string; backend: string };

/** Everything from building the request to the parsed result, for one item. Touches no state. */
export async function computeAction(
  item: ZoteroAPI.Item,
  kind: ActionKind,
  settings: ActionSettings,
  onCancel: (cancel: () => void) => void,
  existingTags?: string[],
): Promise<ActionResult>;

/** The write-tool arguments that save a summary as this item's note, as the pane's Save as note uses. */
export function summaryNoteArgs(item: ZoteroAPI.Item, text: string): Record<string, unknown>;
```

- `computeAction` is today's `runAction` body from `const ctx = …` to the result, returning the result state. For `tags` it uses `existingTags` when given, else `await libraryTags(item.libraryID)`.
- `PaneState`'s four result variants become `ActionResult`'s.

- [ ] **Step 1: Create `src/ui/state.ts`** and move `PaneState`, `states` and `setState` into it, adding the listeners and `deleteState`.

- [ ] **Step 2: Create `src/ui/actions.ts`** with the moved pieces and `computeAction`, `summaryNoteArgs`.

- [ ] **Step 3: Rewire `src/ui/assistant.ts` without changing what the pane does**

- Import `states`, `setState` and `PaneState` from `state.js`; `ActionKind`, `RUNNING_LABEL`, `eligible`, `computeAction`, `summaryNoteArgs` from `actions.js`.
- At module scope: `onStateChange((itemID) => { for (const [body, mount] of mounts) if (mount.itemID === itemID) render(body, mount.doc, itemID); });`
- `runAction(item, kind)` keeps the running guard, sets the running state and its `with …` label as today, calls `computeAction` with the same `onCancel` wiring, then `setState(item.id, result)`. The `CancelledError` and error handling stay as they are.
- The pane's summary case builds its arguments with `summaryNoteArgs(item, state.note)`; the result must equal today's two object literals.

- [ ] **Step 4: Run the check**

Run: `mise run check`. Expected: green.

- [ ] **Step 5: Commit**

```bash
git add src/ui/state.ts src/ui/actions.ts src/ui/assistant.ts
mise exec -- git commit -m "♻️  CHORE: share the Assistant's per-item action and state between modules" -m "What: computeAction, the state store and their types move out of assistant.ts into actions.ts and state.ts.
Why: the bulk window (design 6.3) needs the same per-item action and must store results where the item's pane reads them.
How: a pure move; the single-item flow keeps its states, labels and messages." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

- [ ] **Step 6 (controller): Check the single-item path in Zotero**

Install the build. With `entry` as in Task 4, `zotero_execute_js`: `entry("aiops-assistant-suggest-tags").onCommand(new Event("command"), { items: [Bulk Two], setEnabled() {} })`; after 2 s select `Bulk Two` in the item tree and return the Assistant section's `textContent`. Expected: two tag boxes, `aiops-bulk-existing` ticked and `aiops-bulk-new` unticked with `(new tag)`, and the button `Add selected tags`. Restore the selection.

---

### Task 4: The bulk run and its window

**Files:**
- Create: `src/ui/bulk.ts`, `addon/static/bulk.xhtml`
- Modify: `src/ui/assistant.ts` (`menuItem`, `unregisterAssistant`)
- Test: none in the repo; the controller checks it in Zotero.

**Interfaces:**
- Consumes: Tasks 1 to 3; `runTool` from `src/mcp/runner.ts`; `writeTools`; `el`, `button` from `src/ui/dom.ts`; `actionSettings`, `libraryTags` from `src/assistant/zotero.ts`; `count` from `src/zotero/library.ts`.
- Produces, `src/ui/bulk.ts`:

```ts
export const BULK_MAX_ITEMS = 100;
export const BULK_CONCURRENCY = 3;
/** True while a bulk run or an apply is in progress. */
export function isBulkRunning(): boolean;
/** Run kind for every item that can take it, and show the results in the window. */
export function openBulkAssistant(kind: ActionKind, items: ZoteroAPI.Item[]): void;
/** Stop the run, let the call in flight finish, close the window. */
export function closeBulkAssistant(): void;
```

- The page `addon/static/bulk.xhtml` is a shell like `assistant.xhtml`: `<title>Assistant</title>`, the same stylesheet and body style, and `<div id="root"></div>`. It is served at `chrome://aiops-zotero-mcp/content/bulk.xhtml` with no build change.
- The window is opened like the Library assistant (`src/ui/window.ts:20`): `main.openDialog(url, "aiops-bulk-assistant", "chrome,resizable,centerscreen,dialog=no,width=760,height=600")`. Its `unload` listener is attached only after `load`. An open window is reused for a new run.
- For checking, the window carries these markers: `#aiops-bulk-title`, `#aiops-bulk-status`, `#aiops-bulk-rows`, and one `div` with `data-item-key="<key>"` per item, in selection order.

- [ ] **Step 1: Write `addon/static/bulk.xhtml`.**

- [ ] **Step 2: Implement `openBulkAssistant`**

- `actionSettings()` once; on failure every item gets the error.
- Jobs in selection order. `skip` from Global Constraints. `run`: set the item's pane state to running, call `computeAction` with the run's settings (and the tag list for `tags`), store the result with `setState`, return it.
- `runBatch` with `BULK_CONCURRENCY`. `Stop` sets the run's cancelled flag and calls every cancel function the running jobs registered. The window's `unload` does the same.
- Afterwards: errors go to the pane as its error state; stopped items lose their pane state.
- The window shows the title, the status line, `Stop` while running, and one block per item per Global Constraints: Running, Skipped, Error, Stopped, and for results the item's text (summary text; each tag, collection path or related title on its own line). Boxes, `Select all`, `Select none` and `Discard` come in Task 5; the apply button in Task 6.

- [ ] **Step 3: Change the menu** in `menuItem` (`src/ui/assistant.ts`): `onShowing` enables per Global Constraints, with `isBulkRunning()`; `onCommand` opens the bulk window when more than one item is selected, otherwise today's path. `unregisterAssistant()` calls `closeBulkAssistant()` first.

- [ ] **Step 4: Run the check**

Run: `mise run check`. Expected: green.

- [ ] **Step 5: Commit**

```bash
git add src/ui/bulk.ts src/ui/assistant.ts addon/static/bulk.xhtml
mise exec -- git commit -m "✨ FEATURE: Assistant menu actions run on up to 100 selected items in a review window" -m "What: the item menu's Assistant actions accept a multi-selection and open a window with one block per item, a few requests in flight at a time and a Stop button.
Why: design 6.1 to 6.4: acting on many items meant one item at a time.
How: a pure runBatch drives computeAction per item; each result is also stored as the item's pane state." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

- [ ] **Step 6 (controller): Check it in Zotero**

Install the build. Reach the menu entries with `zotero_execute_js`:

```js
const entry = (l10nID) => Zotero.MenuManager._menuManager.getCustomMenuOptions("main/library/item")
  .find((option) => option.menuID.endsWith("-aiops-assistant-item")).menus[0].menus.find((menu) => menu.l10nID === l10nID);
const showing = (l10nID, items) => { let enabled = null; entry(l10nID).onShowing(new Event("popupshowing"), { items, setEnabled: (value) => { enabled = value; } }); return enabled; };
```

and the window with `Services.wm.getEnumerator(null)`, taking the window whose `document.documentURI` ends in `bulk.xhtml`.

| Check | Action | Expected |
|---|---|---|
| Gate | `showing("aiops-assistant-summarise", items)` for `[]`, `[Bulk One]`, `[Bulk One, Bulk Two]`, `[child note]`, `[Bulk Trashed]`, and the fixture books repeated to 101 items | `false`, `true`, `true`, `false`, `false`, `false` |
| Gate, collections | `showing("aiops-assistant-suggest-collections", [Bulk One, child note])` | `false` |
| Skipped and results | `entry("aiops-assistant-suggest-tags").onCommand(new Event("command"), { items: [Bulk One, Bulk Two, child note, Bulk Trashed], setEnabled() {} })` | Title `Assistant: Suggest tags on 4 items`; blocks in that order; `skipped: note`; `skipped: in the trash`; status `2 done · 2 skipped` and `From canned via bulk-test.`; `Bulk One` lists `aiops-bulk-new (new tag)` only (it already has the other tag); `Bulk Two` lists `aiops-bulk-existing` and `aiops-bulk-new (new tag)` |
| Stand-in asked | `curl -s http://127.0.0.1:18765/stats` before and after | exactly 2 more requests |
| Pane shows the same | Select `Bulk Two` | Its Assistant section shows the two tag boxes and `Add selected tags` |
| Run in flight, gate | Restart the stand-in with `FAKE_DELAY_MS=1500`; start summaries on 6 fixture books; `showing(…)` at once | `false`; `true` once the run has finished |
| Stop | Same, then click the window's `Stop` after 2 s | When the run ends, every block is either finished or `Stopped`, and the status line's done and stopped counts add up to 6; the finished blocks show their text; `/stats` shows at most 6 requests; a stopped item's pane shows no result |
| Close | Same, but close the window after 2 s instead | The window is gone; `/stats` shows at most 6 requests |
| Deleted mid-run | Start summaries on 3 books including `Bulk Six`, and erase `Bulk Six` at once | The run finishes; that block shows an error; the other two show their text |
| Reuse | With the window open, start tags on `[Bulk Two]` | The same window shows `Assistant: Suggest tags on 1 items`… see Step 7 |

- [ ] **Step 7 (controller): One wording to settle**

The title counts items with `count(n, "item")`, so one item reads `on 1 item`. A single-item run only happens when the window is reused on a one-item selection, which the menu never does (it opens the bulk window only for two or more). `openBulkAssistant` must therefore still accept one item, and the expected title in the Reuse check is `Assistant: Suggest tags on 1 item`.

Fix defects in a new commit and repeat Step 6.

---

### Task 5: Ticking and Discard

**Files:**
- Modify: `src/ui/bulk.ts`
- Test: none in the repo; the controller checks it in Zotero.

**Interfaces:**
- Consumes: Task 4. `checkbox(doc, label, checked, note)` from `src/ui/dom.ts` returns `{ row, input }`.

- [ ] **Step 1: Implement the result rows' boxes and buttons** per Global Constraints: summary `Save as note` ticked; tags per tag; collections per path; related per item; `Select all`, `Select none`, `Discard`. `Discard` deletes the pane state of every item in the run whose pane state is still this run's result, then clears the window. The apply button isn't shown until Task 6.

- [ ] **Step 2: Run the check**

Run: `mise run check`. Expected: green.

- [ ] **Step 3: Commit**

```bash
git add src/ui/bulk.ts
mise exec -- git commit -m "✨ FEATURE: tick suggestions in the bulk window, and discard them" -m "What: each result block has the same boxes and defaults as the item's pane, with Select all, Select none and Discard.
Why: design 6.4: the user chooses what to keep.
How: Discard clears each item's pane state as well as the window." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

- [ ] **Step 4 (controller): Check it in Zotero**

Install the build, with the stand-in back at its default delay.

| Check | Action | Expected |
|---|---|---|
| Boxes | Start tags on `[Bulk Two, Bulk Three]` | In each block the `aiops-bulk-existing` box is ticked and `aiops-bulk-new (new tag)` is not |
| Select all / none | Click each | After `Select all` every box in every block is ticked; after `Select none` none is |
| Collections | Start collections on `[Bulk Two, Bulk Three]` | Two blocks, each `aiops-bulk-test <stamp> / Target : canned`, ticked |
| Related | Start related on `[Bulk Two, Bulk Three]` | Two unticked boxes in each block, `Bulk Target : canned` and `Bulk Four : canned` |
| Summary | Start summaries on `[Bulk Two]` | The text, and a ticked `Save as note` |
| Discard | With `Bulk Two` selected, click `Discard` | The window clears; `Bulk Two`'s pane shows no result |

---

### Task 6: Applying

**Files:**
- Modify: `src/ui/bulk.ts`
- Test: none in the repo; the controller checks it in Zotero.

**Interfaces:**
- Consumes: `planBulkApply` (Task 2), `runTool`, `writeTools`, `summaryNoteArgs`, `collectionKeysOf` (`src/assistant/zotero.ts`).

- [ ] **Step 1: Implement Apply** per Global Constraints: leave out items whose pane state is no longer the window's result; plan with `planBulkApply`; one call after another, dry run then real call, with `{ logError: (e) => Zotero.logError(e) }`; write each line to the pane state; stop before the next call when the window has been closed or `closeBulkAssistant()` was called. While applying, the apply button and `Discard` are disabled and the status line reads `Applying…`. Afterwards the boxes are disabled.

- [ ] **Step 2: Run the check**

Run: `mise run check`. Expected: green.

- [ ] **Step 3: Commit**

```bash
git add src/ui/bulk.ts
mise exec -- git commit -m "✨ FEATURE: apply ticked suggestions from the bulk window" -m "What: one button applies every ticked suggestion through the write tools, a dry run first.
Why: design 6.5: the window is where a bulk run is reviewed and kept.
How: items ticked for the same set share one call and one undo step; an item already handled in its pane is skipped; closing the window stops after the call in flight." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

- [ ] **Step 4 (controller): Check it in Zotero**

Install the build. Read items back with the bridge (`item.getTags()`, `item.getNotes()`, `item.relatedItems`, `item.getCollections()`, `Zotero.UndoHistory.getUndoAction()`). Each row uses fixtures no earlier row changed.

| Check | Action | Expected |
|---|---|---|
| One call for a shared set | Start tags on `[Bulk Two, Bulk Three]`, `Select all`, click `Add ticked tags` | Both items have both tags; both blocks `Added 2 tag(s).`; the next undo action is `undo-action-add-tag` with `count` 2 |
| Applied once | Start tags on `[Bulk Four, Bulk Five]`. Select `Bulk Four` and, in its own pane section, click `Add selected tags`. Back in the window, `Select all`, apply | `Bulk Four`: `Skipped: handled in the item's pane`; `Bulk Five`: `Added 2 tag(s).`; `/stats` unchanged by the apply |
| Collections | Start collections on `[Bulk Two, Bulk Three]`, apply | Both are in `Target`; blocks `Added to 1 collection(s).` |
| Related | Start related on `[Bulk Two, Bulk Three]`, `Select all`, apply | Each is linked both ways to `Bulk Target` and to `Bulk Four`; blocks `Linked 2 related item(s).`; the next undo action is `undo-action-add-related` |
| Summaries | Start summaries on `[Bulk Two, Bulk Three]`, apply | A child note on each that starts `Test summary.`; blocks `Saved the summary as a note.` |
| Nothing ticked | Start tags on `[Bulk Seven, Bulk Eight]`, click `Select none` | `Add ticked tags` is disabled; `/stats` and the items are unchanged |
| Gate during apply | Start collections on `[Bulk Four]`; in one script: click `Add to ticked`, then at once `showing("aiops-assistant-summarise", [Bulk One])` | `false` |
| Failed call | Start tags on `[Bulk Seven]`, tick its box, erase `Bulk Seven`, apply | Block `Nothing changed: No item with key …` |

Restore the item tree's selection after each check that selects an item.

- [ ] **Step 5 (controller): Check the plugin stopping mid-run**

Restart the stand-in with `FAKE_DELAY_MS=1500`. Start summaries on 6 fixture books that still exist and immediately reinstall the build with `zotero_plugin_install`. Expected: the window is gone; `/stats` shows at most 6 more requests; afterwards `showing("aiops-assistant-summarise", [Bulk One])` is `true`.

---

### Task 7: Document, verify whole, release

**Files:**
- Modify: `README.md`

- [ ] **Step 1: README.** Under `## Assistant`, after the line `Nothing changes until you click …` (`README.md:92`), add:

```
**Many items at once:** the same four actions in the item's right-click menu also work on a selection of up to 100 items. The results open in a window, one block per item, where you tick what to keep; each item also keeps its own result in its Assistant section. **Select all** and **Select none** tick every box or none, and **Discard** throws the suggestions away. Items that can't take an action are listed as skipped, for example child attachments and notes. Closing the window while suggestions are still coming stops the run. Closing it while changes are being applied stops after the change in flight; the rest keep their suggestions on their items.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
mise exec -- git commit -m "📚 DOC: README explains the Assistant actions on many selected items" -m "What: a paragraph in the Assistant section on the selection menu actions and the review window.
Why: design 6.7.
How: what it does, what is skipped, and what closing the window does." -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

- [ ] **Step 3 (controller): Verify everything once more on the final build**

Install the build; repeat every check of Tasks 3 to 6 on fresh state; run `mise run check` and the live suite (`fnox exec -c /Users/tvl/Documents/repos/tvl/aiops/aiops-zotero-mcp/fnox.toml -P shell -- mise run test:live`, 30 of 30 in `library.test.ts`); then the whole-branch review and its one fix round.

- [ ] **Step 4 (controller): Clean up Zotero**

Restore the two preferences from `restore.json`; trash the fixtures and the test collection with its subcollection; stop the stand-in server and delete the workspace tooling.

- [ ] **Step 5: Cut the release and stop for the user's go-ahead**

`mise exec -- cz bump --yes --bump-message $'🚀 RELEASE: v0.16.0\n\nCo-Authored-By: Claude Code <noreply@anthropic.com>'`, then `mise run build`, then install `build/aiops-zotero-mcp-0.16.0.xpi` and confirm the installed hash. Show the user the log and the new `CHANGELOG.md` section. **Do not continue until the user says so.**

- [ ] **Step 6: Land, on the user's go-ahead**

`wt merge --no-squash --no-remove --format json main`; `git push origin main --follow-tags`; `git push origin refs/tags/v0.16.0` (the tag is lightweight, so the push before it doesn't carry it); `gh release create v0.16.0 build/aiops-zotero-mcp-0.16.0.xpi --title v0.16.0 --notes-file <file>` with notes in the What / Why / How form.
Then confirm the outcome: download the asset back and compare hashes, read `updates.json` on `main`, and watch `ci` and `commitizen` with `gh run list --commit <sha>`.
