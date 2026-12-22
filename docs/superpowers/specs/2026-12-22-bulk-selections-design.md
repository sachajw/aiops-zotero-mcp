# Bulk selections: design

- Date: 2026-12-22
- Branch: `feat/bulk-selections`, base `main` at `ea64187` (v0.14.0)
- Status: approved by the user on 2026-12-22.

## 1. Intent

The user asked to "allow for bulk selections" and chose both halves:

1. **Assistant on many items.** The Assistant submenu of the item context menu (Summarise to note, Suggest tags, Suggest collection, Suggest related) runs for every selected item, and one window shows the results to review and apply.
2. **Tools on many items.** The MCP tools that take one `item_key` also take `item_keys`, and do the same for every key.

The user gave no reason beyond that. The design assumes the point is to stop repeating one step per item.

Both parts are used through the same tools: the in-Zotero assistant applies suggestions by calling the write tools (`src/ui/assistant.ts:143`), as the Library assistant and MCP clients do.

## 2. Goals, non-goals, anti-goals

### Goals

- G1. With 1 to 100 items selected, each Assistant menu action is enabled and runs for every item that can take it.
- G2. One window shows progress, a Stop button, and each item's result with checkboxes. One button applies what is ticked.
- G3. The safety model is unchanged: nothing changes until the user applies it, and every apply is a dry run first.
- G4. `zotero_get_item`, `zotero_get_annotations`, `zotero_list_notes`, `zotero_get_attachment` and `zotero_update_item`, `zotero_set_related` accept `item_keys` (up to 100; 20 for `zotero_get_item`). `zotero_add_note` accepts `parent_item_keys` (up to 100). Existing `item_key` calls behave exactly as today.
- G5. Project conventions hold: strict inputs, `ToolError` for caller-fixable problems, dry run, all-or-nothing writes with one undo step per call, and README, `docs/usage.md` and live-test coverage for every changed tool.

### Non-goals

- `zotero_get_fulltext` and `zotero_rename_attachment` stay single-item.
- No apply without review.
- No new tools.
- No per-item batch form: with `item_keys` every key gets the same change.
- Bulk results are not saved across Zotero restarts. Single-item results aren't today either (`states` is in memory, `src/ui/assistant.ts:62`).
- No change to the Library assistant beyond what the new inputs give it.
- No change to the Assistant item-pane section, the single-item flow, or the Zotero menu labels.

### Anti-goals

A failure even if the feature "works":

- A bulk apply changes something the user did not tick, or half-applies a ticked group without saying so.
- Unbounded parallel model requests, or a run that cannot be stopped.
- An existing `item_key` caller breaks. The repo is public and installed copies update themselves (`CLAUDE.md:84`).
- The item pane stops working the way it does today for one item.

## 3. Constraints

From the project (`CLAUDE.md` unless noted):

- A new or changed tool input needs a README table row, a `docs/usage.md` §5 entry and live coverage in `tests/live/library.test.ts` (line 50).
- Tools return `{ summary, data }`; the summary is one paragraph, because the live tests split on the first blank line (line 52).
- Inputs are strict: unknown keys fail, and `tools/list` publishes `additionalProperties: false` (line 53). `defineTool` calls `.strict()` on the input, so the input must stay one zod object (`src/mcp/tool.ts:45`).
- `ToolError` for anything the caller can fix (line 54).
- Write tools take `zDryRun`, return `dryRunResult(...)` before changing anything, resolve `libraryOf(id, { write: true })`, and validate everything before the first mutation (line 55).
- Changes to existing objects go through `undoable(label, fn)` with `save()`, never `saveTx()`; `saveAllOrNone` does this for batches; creation isn't undoable (line 57). If one tool makes two changes and the second fails, the error must say what already changed (line 59).
- Unit tests import `src/` with no `Zotero` global: no Zotero access at module load or in default parameters (line 79). `src/assistant/` is pure except `zotero.ts`; `src/ui/` touches Zotero and isn't unit-tested (line 64).
- UI DOM is built with `createElementNS` and `textContent` only: these are privileged windows (line 72).
- A Zotero API the plugin hasn't used yet is checked in the running Zotero before it is called, then declared in `src/zotero/globals.d.ts` (line 29).

Checked for this design:

- **zod 4.6.7** (the project's version): a strict object with a `superRefine` rule passes `defineTool`, still rejects unknown keys, and enforces the rule when a call is validated. `z.toJSONSchema` does not throw, but it does not publish the rule: clients see both fields as optional. The field descriptions must therefore state the rule.
- **Zotero 11.0** (installed here; `CLAUDE.md:5` still says tested on 10.0.9), read from the app's `omni.ja` with `unzip -p`, not seen at runtime:
  - The item menu's context gets `items` = `ZoteroPane.getSelectedItems()` (`zoteroPane.js:4025`, `:4100`, `:4564`).
  - With several regular items selected, Zotero shows its own batch-editing prompt, or the item pane in batch-editing mode once the user enables it (`itemPane.js:154-157`). A mixed selection shows a message pane.
  - In batch-editing mode Zotero hides every pane except the header and the info pane, plugin sections included (`itemDetails.js:258-260`, `itemPaneContainerBase.mjs:114-116`).
  - Zotero calls a section's item-change hook on every render (`itemPaneSectionElementBase.mjs:31-33`), so the Assistant section returns when a single item is selected again.

## 4. Approaches

### Part A: tools on many items

| | | Trade-off |
|---|---|---|
| **Chosen** | Add `item_keys` to the existing tools; keep `item_key` | One tool per job. Either/or rule is enforced at validation and stated in the field descriptions. |
| Dropped | Separate bulk tools (`zotero_get_items`, …) | Every client's tool list grows; docs and live tests double. |
| Dropped | Replace `item_key` with `item_keys` | Breaks every caller, including installed copies that update themselves. |

### Part B: Assistant on many items

| | | Trade-off |
|---|---|---|
| **Chosen** | One bulk run, one review window | One place to review and apply. A new window to build and check by hand. |
| Dropped | One bulk run, review in each item's pane | Little to build, but applying stays one item at a time. |
| Dropped | Route through the Library assistant | One approval card per change, and it has no tuned action prompts. |
| Dropped | Apply without review | Breaks "nothing changes until you choose what to keep" (`README.md:92`). |

### The item-pane section on a multi-selection

The user first chose to make the section show "N items selected" and the four buttons while several items are selected. Reading Zotero 11's source then showed that Zotero hides plugin sections while a batch is edited (section 3), so that cannot be built as described.

**Call made for the user to overturn:** no change to the section. On Zotero 11 a multi-selection shows Zotero's batch-editing prompt, a message pane, or batch-editing mode with the Assistant section hidden. Bulk actions are reached from the context menu only. The alternative, un-hiding the section after each Zotero render, fights Zotero's own behaviour and is not designed here.

## 5. Part A: tools

### 5.1 Shared schema pieces (`src/zotero/library.ts`)

- Move `zKeys` here from `src/tools/write.ts:23`, unchanged: `z.array(zKey).min(1).max(100)`.
- A helper that adds the pair to an object schema and enforces the rule with `superRefine`:
  - `item_key` / `item_keys`: exactly one.
  - `parent_item_key` / `parent_item_keys`: at most one, because `zotero_add_note` takes neither for a standalone note.
  - Rule message: `Give item_key or item_keys, not both` (likewise for `parent_item_key`). It becomes a validation error the model can fix.
  - Descriptions, since `tools/list` doesn't publish the rule:
    - `item_key`: `One item. Give this or item_keys, not both.`
    - `item_keys`: `Up to 100 items; the same call for each. Give this or item_key, not both.` (20 for `zotero_get_item`.)
- Duplicate keys are processed once; first appearance decides the order.
- `library_id` applies to every key, as today.

### 5.2 Read tools: one result per key

With `item_keys`, `data` is an array with one entry per key, in order. A key that can't be read gets `{ key, error }` with the message the single-key call would throw. With `item_key`, output is unchanged.

A small helper does this: it runs a function per key and turns what it throws into an error entry. Unexpected errors (not `ToolError`) are also written with `Zotero.logError`. The helper takes the function as an argument, so it is unit-testable without Zotero.

| Tool | Entry on success | Notes |
|---|---|---|
| `zotero_get_item` | `itemDetail(item)`, which already has `key` | Cap 20. Each entry carries the item's notes and attachment details. |
| `zotero_get_annotations` | `{ key, annotations: [...] }`, same annotation objects as today | An item with no attachments gives `annotations: []`, not an error. |
| `zotero_list_notes` | `{ key, notes: [...] }` | A non-regular item is an error entry, as today. |
| `zotero_get_attachment` | `attachmentView(att)`, which already has `key` | A non-attachment is an error entry, as today. |

Summaries (one paragraph): `3 items, 1 not read`; for annotations `12 annotations on 3 items, 1 not read`; for notes `5 notes on 3 items`; for attachments `3 attachments, 1 not read`. Omit the second part when nothing failed.

Example, `zotero_get_annotations` with two keys:

```json
{ "summary": "4 annotations on 1 item, 1 not read",
  "data": [ { "key": "ABCD2345", "annotations": [ { "key": "WXYZ2345", "attachmentKey": "EFGH5678", "type": "highlight", "text": "…" } ] },
            { "key": "ZZZZ9999", "error": "No item with key ZZZZ9999 in library 1" } ] }
```

### 5.3 Write tools: the same change on every key

Every write validates all keys before the first change. One bad key refuses the whole call and nothing changes, as `zotero_set_collections` does today.

**`zotero_update_item` + `item_keys`** (`src/tools/write.ts:219`)

- The same `fields` and `creators` on each item.
- Per item: refuse notes and annotations, then `validateItemData` for that item's type. Prefix a failure with the key: `ABCD2345: Not fields of book: …`.
- Plan, returned by the dry run and the real call: `{ items: [{ key, changes: [{ field, from, to }], creators?: { from, to } }], unchanged: [keys with nothing to change] }`.
- If nothing would change on any item, return `Nothing to change on 3 items` with the plan, without saving or staging an undo step (as `zotero_set_related` does today).
- Otherwise `saveAllOrNone` over the items that change, labelled `undo-action-edit-metadata` with `count` = number of items changed. One undo step.
- Summary: `Updated 3 items (5 field changes, creators replaced); 1 item already as asked`.

**`zotero_set_related` + `item_keys`** (`src/tools/write.ts:541`)

- Every listed item gets the same `add` and `remove` links, each in both directions.
- Refuse: a key in both `add` and `remove`; a listed key that is also in `add` or `remove` (`An item can't be related to itself`); a listed item that is an annotation.
- Plan: `{ items: [{ item, add, remove, unchanged }] }` per listed item, with the same `KEY Title` strings as today, since what is added differs per item.
- No change on any item: `Nothing to change: the related items are already as asked`.
- Otherwise one `undoable` step, labelled add-related if any link is added, else remove-related.
- Summary: `Updated related items of 3 items (3 linked, 1 unlinked)`.

**`zotero_add_note` + `parent_item_keys`** (`src/tools/write.ts:592`)

- The same note under each parent.
- Refuse: `parent_item_keys` with `parent_item_key`; `parent_item_keys` with `collection_keys` (today's message); any parent that isn't a regular item.
- Plan: `{ parentKeys: [...], collectionKeys: [], chars }`. Dry run: `Would add 3 notes`.
- Apply: all notes in one `Zotero.DB.executeTransaction` with `save()`, staging no undo action, because creation isn't undoable. A failure leaves no note.
- Result: `{ summary: "Added 3 notes", data: { parentKeys: [...], noteKeys: [...], chars: 420 } }`.

### 5.4 Part A docs and tests

- README tools table: one clause per changed tool, e.g. `zotero_get_item`: "one item, or up to 20 with `item_keys`".
- `docs/usage.md` §5: `item_key`\* | `item_keys`\* (up to N) on the changed rows.
- Live tests (`tests/live/library.test.ts`):
  - Each read tool with `item_keys`: entries in order, an error entry for an unknown key.
  - Each changed tool with neither key and with both: `isError` with the rule message.
  - `zotero_update_item`: dry run lists per-item changes; the real call changes all; one ineligible key refuses the call and changes nothing.
  - `zotero_set_related`: two items linked to one target, both ways; a listed key in `add` is refused.
  - `zotero_add_note`: a note under each of three parents; one bad parent refuses the call and creates nothing.
- Unit tests: the rule through `tool.input.safeParse` for each changed tool (schemas only, no Zotero), and the per-key helper.

## 6. Part B: Assistant bulk run and review window

### 6.1 Menu (`menuItem`, `src/ui/assistant.ts:289`)

- `onShowing`: enabled when no bulk run is active, 1 to 100 items are selected, and at least one passes `eligible` plus the action's condition (top-level for collections, regular item for related). With one item this is today's rule.
- `onCommand`:
  - One selected item: today's path, unchanged (`revealSection()`, then `runAction`).
  - Two or more: `openBulkAssistant(kind, items)`.
- Ineligible items aren't filtered out before the run; they are listed as skipped with a reason: `in the trash`, `child attachment`, `note`, `a child item` for collections, `not a regular item` for related.

### 6.2 Batch runner (`src/assistant/batch.ts`, new, pure)

`runBatch(jobs, { concurrency, isCancelled })` returns one outcome per job, in job order.

- At most `concurrency` (3) jobs run at once; the next starts as one finishes.
- A job may carry a `skip` reason. It isn't run and comes back as `skipped`.
- `isCancelled()` true: no job starts, each running job's cancel function is called, and its outcome is `cancelled`.
- A job that throws `CancelledError` is `cancelled`; any other error is `error` with the message.

### 6.3 Sharing the single-item action

Today `runAction` (`src/ui/assistant.ts:90`) builds the request, sends it, parses the reply and stores the result. Split it in two without changing what the pane does for one item:

- `computeAction(item, kind, settings, onCancel)`: everything from building the request to the parsed result. It returns the `summary`, `tags`, `collections` or `related` part of the pane state, including the "nothing to suggest" results, and doesn't touch `states`.
- `runAction(item, kind)`: the running guard, the running state, `computeAction`, `setState`, and the error and cancel handling, as today.
- The bulk run calls `computeAction` per item.

Settings (`actionSettings()`, `src/assistant/zotero.ts:132`) are read once per run, and the library's tag list once per library, so every result in a run comes from the same model and backend.

Each item's result is also stored with `setState(item.id, result)`, the very same object the window keeps, so selecting that item alone shows it in the pane, where it can be applied as today. An item removed during the run ends as an error row.

### 6.4 Review window (`src/ui/bulk.ts` and `addon/static/bulk.xhtml`, new)

- Opened like the Library assistant window (`src/ui/window.ts:20`): `openDialog` on `chrome://aiops-zotero-mcp/content/bulk.xhtml`, resizable, `dialog=no`, 760×600. The build copies `addon/static/` to `content/` (`scripts/build.mjs:32`), so the new file is served without build changes. The unload listener is attached only after load (`src/ui/window.ts:31`).
- The page is an empty shell like `assistant.xhtml`. All content is built with `el`, `button` and `checkbox` (`src/ui/dom.ts`), in English, as the pane's buttons are.
- One window. One run at a time: the menu stays disabled while a run is active. Starting another run when the window is open replaces its content; the earlier results stay on their items.
- Closing the window during a run stops it, as Stop does. Closing it while applying stops after the call in flight: the groups not sent keep their suggestion state, so each can still be applied from its item's pane.
- `unregisterAssistant()` (`src/ui/assistant.ts:405`) does the same when the plugin is disabled or Zotero shuts down, and closes the window.

Layout, top to bottom:

1. `Assistant: {Action} on {N} items`, where Action is Summarise, Suggest tags, Suggest collection or Suggest related.
2. Status line. While running: `18 of 24 done`, plus `· 2 failed`, `· 3 skipped` when not zero. When finished: `19 done · 2 failed · 3 skipped`, and `From {model} via {backend}.` once the first result arrives.
3. Buttons: `Stop` (only while running), `Select all`, `Select none`, the apply button, `Discard`.
4. One block per item, in selection order:
   - Running: title and `Running…`.
   - Skipped: title and `skipped: {reason}`, dimmed.
   - Error: title and the message, in red, as the pane shows it.
   - Stopped: title and `Stopped`.
   - Summary: title, the summary text (read-only, selectable), and a `Save as note` box, ticked.
   - Tags: title, then one box per tag. Library tags are ticked; new tags are unticked and marked `(new tag)`. Same defaults as the pane (`src/ui/assistant.ts:227`).
   - Collections: title, then one box per suggested collection path with its reason. The first is ticked (`src/ui/assistant.ts:247`).
   - Related: title, then one box per suggested item with its reason, none ticked (`src/ui/assistant.ts:264`).
   - An item with nothing to suggest shows the pane's wording, e.g. `No tags to add: the suggestions were all tags the item already has.`

`Select all` and `Select none` set every suggestion box and every `Save as note` box.

### 6.5 Applying

- Apply buttons, disabled while running, while applying, and when nothing is ticked: `Save ticked as notes`, `Add ticked tags`, `Add to ticked`, `Link ticked`.
- `Discard` deletes the pane state of every item in the run, as the pane's Discard does for one item (`src/ui/assistant.ts:195`), and clears the window.
- **Applied once.** A result can be applied from the window or from the item's pane. When Apply is clicked, every ticked item is checked first: its current pane state must still be the result object the window holds. If it was applied or discarded in its pane, or a newer run replaced the result, it is left out and its row says `Skipped: handled in the item's pane`. That stops a second identical note, which couldn't be undone (`README.md:204`).
- Calls are worked out for the items that remain by a pure function, `planBulkApply`, so it can be unit-tested:
  - Tags, collections, related: items that ticked the same set form one call, using Part A's `item_keys`: `zotero_set_tags { item_keys, add }`, `zotero_set_collections { item_keys, add }`, `zotero_set_related { item_keys, add }`. A group can never contain one of its own targets, because an item's suggestions never include itself (`src/ui/assistant.ts:129`).
  - Summaries: one `zotero_add_note` per ticked item with that item's text. Under the item for a regular item, or in the attachment's collections for a standalone one, as the pane does (`src/ui/assistant.ts:210`).
- Calls run one after another. Each is a dry run and then the real call, through `runTool` with the same `WRITE_TOOLS` map the pane uses (`src/ui/assistant.ts:143`).
- A failed dry run changes nothing for that group; its items show `Nothing changed: {message}`. A failed real call shows `Failed: {message}`. Otherwise `Added 2 tag(s).`, `Added to 1 collection(s).`, `Linked 3 related item(s).`, `Saved the summary as a note.`
- Apply outcomes are written to the pane state too, so the item's pane shows the same line.
- After applying, the boxes are disabled.
- Undo: one Edit → Undo step per call. For summaries and related links that is one per item. Backing out a whole run can take several undos; creating notes can't be undone (`README.md:204`).
- The call in flight always finishes, and its outcome reaches its items' panes.

### 6.6 Checks in the running Zotero

The plugin's live tests run over its MCP endpoint, so Part A's behaviour is covered without Zotero's debug bridge. They need the new build installed in Zotero. The checks below look at what the tests can't see, and need the zotero-dev MCP or a person at the app. On 2026-12-22 Zotero was running but its debug bridge wasn't listening on `127.0.0.1:6100`.

Before Part A's code is written:

1. Several notes created inside one `Zotero.DB.executeTransaction` with `save()` and no staged action: all appear, and Edit → Undo shows nothing new. If that misbehaves, create them one by one and report exactly which were created if one fails.
2. Edit → Undo reads sensibly for `undo-action-edit-metadata` with `count: 3`, and one add-related step reverses links on several items.

Before Part B's code is written:

3. Item menu on a multi-selection: `ctx.items` lists every selected row, child attachments and notes included.
4. Zotero 11, two regular items selected, batch editing enabled: the Assistant section is hidden. One item selected again: it is back and shows that item.
5. A second `openDialog` window opens from `content/bulk.xhtml` and closes cleanly while the Library assistant window is open.

### 6.7 Part B tests

- Unit (`src/assistant/batch.ts`): `runBatch` never exceeds the concurrency, keeps job order, skips, captures errors, and on cancel starts nothing more and cancels what runs. `planBulkApply` groups identical ticked sets, puts summaries one per item, and returns nothing when nothing is ticked.
- `src/ui/` stays untested by unit tests, as today. By hand in Zotero:
  1. Two items selected, each action: the window opens, results arrive a few at a time, Stop halts.
  2. Tick, apply, then Edit → Undo as many times as there were calls.
  3. Select one of the items alone: its pane shows the same result.
  4. One item selected: the menu and the pane behave as before.
  5. 101 items selected: the menu is disabled.
  6. Close the window mid-run: nothing else starts.
  7. Apply one item in its pane, then Apply in the window: that item is skipped and no second note appears.
  8. Close the window while applying: the call in flight finishes, later groups are not sent.
- README, Assistant section: the menu actions also work on up to 100 selected items, and results open in a window where you tick what to keep.

## 7. Order of work

1. Part A: its two checks in 6.6, schema pieces, read tools, write tools, unit tests, live tests, docs.
2. Part B: its three checks in 6.6, `runBatch` and `planBulkApply` with tests, the `computeAction` split, the window, the hand checks, README.

### Landing (for the user to decide)

Part A is complete on its own: every change is covered by unit and live tests, and no tool is added or removed. Part B depends on call 1 in section 9 and on hand checks. The choice is how the work reaches `main` and a release:

1. Two landings. Merge and release Part A on its own, then build Part B and release it separately.
2. One landing. Build both, then merge and release once.
3. Build only. The work is committed on the branch; the user merges and releases.

Decided by the user on 2026-12-22: two landings. Part A is merged and released on its own before Part B is built.

## 8. Left to the builder

- Names and placement of the helpers in 5.1 and 5.2.
- How the single-key and many-key paths share per-item code inside each tool.
- The DOM structure and styling of the window.
- File names other than the two suggested in 6.4.

## 9. Calls made for the user to check

Decided by the user: both halves; add `item_keys` and keep `item_key`; one bulk run with one review window; two landings, Part A first.

Made without the user, each stated to them or flagged here:

1. No change to the item-pane section on a multi-selection (section 4), replacing the user's first choice after reading Zotero 11's source.
2. `zotero_get_fulltext` and `zotero_rename_attachment` stay single-item.
3. Reads return one result per key with a per-key error; writes stay all-or-nothing.
4. Caps of 100 keys, and 20 for `zotero_get_item`.
5. Several undo steps per bulk apply.
6. Tools first, then the window.
7. Concurrency of 3, a cap of 100 selected items, one run at a time, and one window.
8. `Select all` ticks every box, new tags included.
9. Closing the window stops a run but keeps finished results on their items.
10. A result is applied once: an item already handled in its pane is skipped by the window's Apply.
11. Closing the window while applying stops after the call in flight.

Calls 10 and 11 answer two of the second reader's questions. The third, how the work lands, the user answered: two landings (section 7).
