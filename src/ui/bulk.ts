/**
 * The bulk run: one Assistant action over the selected items, a few requests in flight at a time,
 * with a Stop button. The drawing lives in bulk-view.ts; this module owns the run, the apply and
 * the window's life. Each result is stored with setState, the very object the row keeps, so the
 * item's pane shows it too; the rows' tick boxes and buttons are drawn there. Apply sends what is
 * ticked through the write tools, a dry run before each call, as the pane does. Nothing may touch
 * Zotero at module load: this file is loaded when the plugin starts.
 */
import { type BatchJob, type BatchOutcome, type Ticked, planBulkApply, runBatch } from "../assistant/batch.js";
import { CancelledError } from "../assistant/transport.js";
import { type ActionSettings, actionSettings, libraryTags } from "../assistant/zotero.js";
import { runTool } from "../mcp/runner.js";
import type { ToolDefinition } from "../mcp/tool.js";
import { writeTools } from "../tools/write.js";
import { type ActionKind, type ActionResult, RUNNING_LABEL, computeAction, summaryNoteArgs } from "./actions.js";
import { type BulkHandlers, buildInto, releaseRun, renderRun, tickedOf, type BulkRunView } from "./bulk-view.js";
import { deleteState, setState, states } from "./state.js";

export const BULK_MAX_ITEMS = 100;
export const BULK_CONCURRENCY = 3;

const BULK_URL = "chrome://aiops-zotero-mcp/content/bulk.xhtml";
const BULK_FEATURES = "chrome,resizable,centerscreen,dialog=no,width=760,height=600";
const HANDLED_IN_PANE = "Skipped: handled in the item's pane";
const REMOVED = "Nothing changed: the item was removed from the library.";

interface BulkRun extends BulkRunView {
  /** Set by Stop, the window's unload, closeBulkAssistant, or a newer run replacing this one. After
   * the run has finished it stops an apply in progress before its next call. */
  cancelled: boolean;
  /** The cancel function of every job in flight. */
  cancels: Set<() => void>;
}

/** Whether a run, or the apply that Task 6 adds, is in flight; the menu's gate reads it. */
const bulk = { running: false, applying: false };
let generation = 0;
let win: Window | undefined;
let current: BulkRun | undefined;

/** True while a bulk run or an apply is in progress. */
export function isBulkRunning(): boolean {
  return bulk.running || bulk.applying;
}

/** Run kind for every item that can take it, and show the results in the window. */
export function openBulkAssistant(kind: ActionKind, items: ZoteroAPI.Item[]): void {
  stopRun(); // One run at a time: a run still in flight is stopped and its window content replaced.
  const run: BulkRun = {
    kind,
    items,
    outcomes: new Array<BatchOutcome<ActionResult> | undefined>(items.length).fill(undefined),
    started: new Array<boolean>(items.length).fill(false),
    finished: false,
    applying: false,
    applied: false,
    lines: new Array<string | undefined>(items.length).fill(undefined),
    cancelled: false,
    cancels: new Set(),
  };
  current = run;
  ensureWindow(run);
  void execute(run);
}

/** Stop the run, let the call in flight finish, close the window. */
export function closeBulkAssistant(): void {
  stopRun();
  if (win && !win.closed) win.close();
  win = undefined;
}

// ------------------------------------------------------------------- the run

function stopRun(): void {
  const run = current;
  if (!run) return;
  run.cancelled = true; // also read by an apply in progress, before each call
  if (run.finished) return;
  for (const cancel of run.cancels) cancel();
}

async function execute(run: BulkRun): Promise<void> {
  const gen = ++generation;
  bulk.running = true;
  try {
    // Skips first: they need no settings, and a settings failure must not touch skipped items.
    const skips = run.items.map((item) => skipReason(item, run.kind, run.items[0]?.libraryID));
    skips.forEach((reason, index) => {
      if (reason !== undefined) run.outcomes[index] = { status: "skipped", reason };
    });
    let settings: ActionSettings;
    let tags: string[] | undefined;
    try {
      settings = await actionSettings();
      // The library's tag list once per run, so each item costs one read; the other kinds read nothing.
      if (run.kind === "tags" && run.items.length) tags = await libraryTags(run.items[0].libraryID);
    } catch (error) {
      failAll(run, error, skips);
      return;
    }
    const where = `${settings.model} via ${settings.backend.label}`;
    const jobs = run.items.map((item, index) => makeJob(run, item, index, skips[index], settings, where, tags));
    // runBatch's outcomes are assigned back: jobs it cancelled before they started have no other
    // writer, and without them such a row stays Queued and isn't counted as stopped.
    run.outcomes = await runBatch(jobs, {
      concurrency: BULK_CONCURRENCY,
      isCancelled: () => run.cancelled,
      onProgress: () => renderRun(run),
    });
    // Every pane state was already written by the job itself, as soon as its outcome was known.
    run.finished = true;
    if (current === run) renderRun(run);
  } finally {
    // A newer run owns the flag when an older one drains after being replaced.
    if (gen === generation) bulk.running = false;
  }
}

/** No backend (or no tag list): no job runs. Every item that takes the action gets the error, as
 * the single-item path does; skipped items keep their skip row and their pane untouched. */
function failAll(run: BulkRun, error: unknown, skips: readonly (string | undefined)[]): void {
  const message = error instanceof Error ? error.message : String(error);
  run.items.forEach((item, index) => {
    if (skips[index] !== undefined) return;
    run.outcomes[index] = { status: "error", message };
    if (Zotero.Items.get(item.id)) setState(item.id, { status: "error", kind: run.kind, message });
  });
  run.finished = true;
  renderRun(run);
}

/** The skip reasons, in the plan's order; undefined when the item takes the action. */
function skipReason(item: ZoteroAPI.Item, kind: ActionKind, firstLibraryID: number): string | undefined {
  if (item.libraryID !== firstLibraryID) return "in another library";
  if (item.deleted) return "in the trash";
  if (item.isNote()) return "note";
  if (item.isAnnotation()) return "annotation";
  if (item.parentItemID !== false) return "child attachment";
  if (kind === "collections" && !item.isTopLevelItem()) return "a child item";
  if (kind === "related" && !item.isRegularItem()) return "not a regular item";
  return busyReason(item.id);
}

/** An item whose own pane is fetching a suggestion or applying one is left to the pane. */
function busyReason(itemID: number): string | undefined {
  const status = states.get(itemID)?.status;
  if (status === "running") return "already running";
  if (status === "applying") return "being applied in its pane";
  return undefined;
}

function makeJob(
  run: BulkRun,
  item: ZoteroAPI.Item,
  index: number,
  skip: string | undefined,
  settings: ActionSettings,
  where: string,
  tags: string[] | undefined,
): BatchJob<ActionResult> {
  return {
    skip,
    // Checked again when the job's turn comes: the item may have been started from its pane while
    // it was queued. The row says so at once; the pane's own run is left alone.
    skipNow: () => {
      const reason = busyReason(item.id);
      if (reason !== undefined) {
        run.outcomes[index] = { status: "skipped", reason };
        renderRun(run);
      }
      return reason;
    },
    run: async (onCancel) => {
      run.started[index] = true;
      renderRun(run); // the row moves from Queued to Running…
      setState(item.id, { status: "running", kind: run.kind, label: `${RUNNING_LABEL[run.kind]} with ${where}…` });
      try {
        const result = await computeAction(item, run.kind, settings, (cancel) => {
          onCancel(cancel);
          // Stop may already have gone by: a cancel registered after it is called at once,
          // so the request doesn't run on for a stopped run.
          if (run.cancelled) cancel();
          else run.cancels.add(cancel);
        }, tags);
        // An item removed while its suggestion was being fetched ends as an error row, not a
        // result: it can no longer receive one.
        if (!Zotero.Items.get(item.id)) throw new Error("The item was removed from the library while the action ran.");
        run.outcomes[index] = { status: "done", value: result };
        setState(item.id, result);
        renderRun(run);
        return result;
      } catch (error) {
        const outcome = outcomeOf(error);
        run.outcomes[index] = outcome;
        // Now, not after the batch: an error is the pane's error state, a stopped item's pane
        // state is cleared; a removed item has no pane, so it ends with none at all.
        if (outcome.status === "error") {
          if (Zotero.Items.get(item.id)) setState(item.id, { status: "error", kind: run.kind, message: outcome.message });
          else deleteState(item.id);
        } else {
          deleteState(item.id);
        }
        renderRun(run);
        throw error;
      }
    },
  };
}

/** The same classification runBatch uses, so the rows agree with its outcomes while it runs. */
function outcomeOf(error: unknown): BatchOutcome<ActionResult> {
  return error instanceof CancelledError
    ? { status: "cancelled" }
    : { status: "error", message: error instanceof Error ? error.message : String(error) };
}

// ---------------------------------------------------------------- the apply

let writeToolMap: ReadonlyMap<string, ToolDefinition> | undefined;
function writeToolsByName(): ReadonlyMap<string, ToolDefinition> {
  return (writeToolMap ??= new Map(writeTools.map((t) => [t.name, t as unknown as ToolDefinition])));
}

/** Apply what is ticked: items whose pane no longer shows this run's result are left out; the rest
 * are planned with planBulkApply and sent one call after another, each a dry run first. Every line
 * is written to the row and to the item's pane state. Closing the window lets the call in flight
 * finish and sends no further call. */
async function applyRun(run: BulkRun): Promise<void> {
  if (bulk.applying || !run.finished || run.applied || current !== run) return;
  const libraryID = run.items[0]?.libraryID;
  const indexOf = new Map(run.items.map((item, index) => [item.id, index]));
  const ticked: Ticked[] = [];
  for (const row of tickedOf(run)) {
    const index = indexOf.get(row.itemID);
    if (index === undefined) continue;
    const outcome = run.outcomes[index];
    if (outcome?.status !== "done" || states.get(row.itemID) !== outcome.value) {
      run.lines[index] = HANDLED_IN_PANE;
      continue;
    }
    // Left out before planning: items ticked for the same set share one call, and a missing key
    // would fail it for all of them.
    if (!Zotero.Items.get(row.itemID)) {
      run.lines[index] = REMOVED;
      deleteState(row.itemID);
      continue;
    }
    ticked.push(run.kind === "summary" ? { itemID: row.itemID, key: row.key, note: row.value[0] } : { itemID: row.itemID, key: row.key, add: row.value });
  }
  const calls = libraryID === undefined ? [] : planBulkApply(run.kind, libraryID, ticked);
  bulk.applying = true;
  run.applying = true;
  // Every planned item shows Applying… in its pane from the start, so the pane can't apply the
  // same suggestion again while earlier calls run; one shared object, so the ones never sent (the
  // window closed) can be told apart and get their result back.
  const applying = { status: "applying", message: "Applying…" } as const;
  const pending = new Set(calls.flatMap((call) => call.itemIDs));
  for (const id of pending) setState(id, applying);
  renderRun(run);
  try {
    for (const call of calls) {
      if (run.cancelled) break;
      // A summary is saved exactly as the pane's Save as note saves it: under a regular item, or in
      // a standalone attachment's collections.
      const item = run.kind === "summary" ? Zotero.Items.get(call.itemIDs[0]) : undefined;
      const args = item ? summaryNoteArgs(item, String(call.args.text)) : call.args;
      const line = await sendCall(call.tool, args, call.done);
      for (const id of call.itemIDs) {
        pending.delete(id);
        const index = indexOf.get(id);
        if (index !== undefined) run.lines[index] = line;
        if (Zotero.Items.get(id)) setState(id, { status: "done", message: line });
        else deleteState(id);
      }
      if (current === run) renderRun(run);
    }
  } finally {
    for (const id of pending) {
      const index = indexOf.get(id);
      const outcome = index === undefined ? undefined : run.outcomes[index];
      if (states.get(id) !== applying) continue;
      if (Zotero.Items.get(id) && outcome?.status === "done") setState(id, outcome.value);
      else deleteState(id);
    }
    bulk.applying = false;
    run.applying = false;
    run.applied = true;
    if (current === run) renderRun(run);
  }
}

/** Dry run, then the real call; the line for the items the call is for. */
async function sendCall(tool: string, args: Record<string, unknown>, done: string): Promise<string> {
  const options = { logError: (e: unknown) => Zotero.logError(e) };
  const preview = await runTool(writeToolsByName(), tool, { ...args, dry_run: true }, options);
  if (preview.kind === "unknown") return "Nothing changed: unknown tool";
  if (preview.isError) return `Nothing changed: ${preview.text}`;
  const result = await runTool(writeToolsByName(), tool, { ...args, dry_run: false }, options);
  if (result.kind === "unknown") return "Failed: unknown tool";
  return result.isError ? `Failed: ${result.text}` : done;
}

// ---------------------------------------------------------------- the window

function handlersFor(run: BulkRun): BulkHandlers {
  return { onStop: () => stopRun(), onApply: () => void applyRun(run) };
}

function ensureWindow(run: BulkRun): void {
  if (win && !win.closed) {
    win.focus();
    const root = win.document.getElementById("root");
    if (root) buildInto(root, run, handlersFor(run));
    return;
  }
  const main = Zotero.getMainWindow();
  if (!main) return;
  const opened = main.openDialog(BULK_URL, "aiops-bulk-assistant", BULK_FEATURES);
  if (!opened) return;
  win = opened;
  opened.addEventListener(
    "load",
    () => {
      const root = opened.document.getElementById("root");
      if (!root) return;
      if (current) buildInto(root, current, handlersFor(current));
      // Only now: the initial about:blank page also fires unload when the real document replaces it.
      opened.addEventListener(
        "unload",
        () => {
          stopRun();
          releaseRun(current);
          if (win === opened) win = undefined;
        },
        { once: true },
      );
    },
    { once: true },
  );
}
