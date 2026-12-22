/**
 * The bulk assistant window: one Assistant action run over the selected items, a few requests in
 * flight at a time, one block per item, and a Stop button. Each result is stored with setState, the
 * very object the row keeps, so the item's pane shows it too. Ticking and applying come in later
 * tasks. Nothing may touch Zotero at module load: this file is loaded when the plugin starts.
 */
import { type BatchJob, type BatchOutcome, runBatch } from "../assistant/batch.js";
import { CancelledError } from "../assistant/transport.js";
import { type ActionSettings, actionSettings, libraryTags } from "../assistant/zotero.js";
import { count } from "../zotero/library.js";
import { type ActionKind, type ActionResult, RUNNING_LABEL, computeAction } from "./actions.js";
import { button, el } from "./dom.js";
import { deleteState, setState, states } from "./state.js";

export const BULK_MAX_ITEMS = 100;
export const BULK_CONCURRENCY = 3;

const BULK_URL = "chrome://aiops-zotero-mcp/content/bulk.xhtml";
const BULK_FEATURES = "chrome,resizable,centerscreen,dialog=no,width=760,height=600";

const ACTION_TITLE: Record<ActionKind, string> = {
  summary: "Summarise",
  tags: "Suggest tags",
  collections: "Suggest collection",
  related: "Suggest related",
};

/** The pane's wording for a result with nothing to suggest (bulk.ts must not import assistant.ts). */
const NOTHING_SUGGESTED: Record<Exclude<ActionKind, "summary">, string> = {
  tags: "No tags to add: the suggestions were all tags the item already has.",
  collections: "No suggestions: nothing fitted better than where it already is.",
  related: "No related items found among the candidates (items in the same collections, with the same tags, or with similar titles).",
};

interface RunParts {
  title: HTMLElement;
  status: HTMLElement;
  from: HTMLElement;
  stop: HTMLButtonElement;
  rows: HTMLElement;
}

interface BulkRun {
  kind: ActionKind;
  items: ZoteroAPI.Item[];
  /** Undefined while the job hasn't settled; replaced by runBatch's own outcomes at the end. */
  outcomes: (BatchOutcome<ActionResult> | undefined)[];
  /** The window's elements, undefined until the page has loaded. */
  parts: RunParts | undefined;
  finished: boolean;
  /** Set by Stop, the window's unload, or a newer run replacing this one. */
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
    parts: undefined,
    finished: false,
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
  if (!run || run.finished) return;
  run.cancelled = true;
  for (const cancel of run.cancels) cancel();
}

async function execute(run: BulkRun): Promise<void> {
  const gen = ++generation;
  bulk.running = true;
  try {
    let settings: ActionSettings;
    let tags: string[] | undefined;
    try {
      settings = await actionSettings();
      // The library's tag list once per run, so each item costs one read; the other kinds read nothing.
      if (run.kind === "tags" && run.items.length) tags = await libraryTags(run.items[0].libraryID);
    } catch (error) {
      failAll(run, error);
      return;
    }
    const where = `${settings.model} via ${settings.backend.label}`;
    const firstLibraryID = run.items[0]?.libraryID;
    const jobs = run.items.map((item, index) => makeJob(run, item, index, settings, where, firstLibraryID, tags));
    const outcomes = await runBatch(jobs, {
      concurrency: BULK_CONCURRENCY,
      isCancelled: () => run.cancelled,
      onProgress: () => renderRun(run),
    });
    run.outcomes = outcomes;
    // Afterwards: errors go to the pane as its error state; stopped items lose their pane state.
    for (const [index, outcome] of outcomes.entries()) {
      const item = run.items[index];
      if (outcome.status === "error") setState(item.id, { status: "error", kind: run.kind, message: outcome.message });
      else if (outcome.status === "cancelled") deleteState(item.id);
    }
    run.finished = true;
    if (current === run) renderRun(run);
  } finally {
    // A newer run owns the flag when an older one drains after being replaced.
    if (gen === generation) bulk.running = false;
  }
}

/** No backend (or no tag list): no job runs; every item gets the error, as the single-item path does. */
function failAll(run: BulkRun, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  run.items.forEach((item, index) => {
    run.outcomes[index] = { status: "error", message };
    setState(item.id, { status: "error", kind: run.kind, message });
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
  if (states.get(item.id)?.status === "running") return "already running";
  return undefined;
}

function makeJob(
  run: BulkRun,
  item: ZoteroAPI.Item,
  index: number,
  settings: ActionSettings,
  where: string,
  firstLibraryID: number,
  tags: string[] | undefined,
): BatchJob<ActionResult> {
  const skip = skipReason(item, run.kind, firstLibraryID);
  // A skipped job is settled from the start: runBatch never runs it.
  if (skip !== undefined) run.outcomes[index] = { status: "skipped", reason: skip };
  return {
    skip,
    run: async (onCancel) => {
      setState(item.id, { status: "running", kind: run.kind, label: `${RUNNING_LABEL[run.kind]} with ${where}…` });
      try {
        const result = await computeAction(item, run.kind, settings, (cancel) => {
          onCancel(cancel);
          run.cancels.add(cancel);
        }, tags);
        // An item removed while its suggestion was being fetched ends as an error row, not a
        // result: it can no longer receive one, so nothing is written to its pane.
        if (!Zotero.Items.get(item.id)) throw new Error("The item was removed from the library while the action ran.");
        run.outcomes[index] = { status: "done", value: result };
        setState(item.id, result);
        renderRun(run);
        return result;
      } catch (error) {
        run.outcomes[index] = outcomeOf(error);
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

// ---------------------------------------------------------------- the window

function ensureWindow(run: BulkRun): void {
  if (win && !win.closed) {
    win.focus();
    const root = win.document.getElementById("root");
    if (root) buildInto(root as HTMLElement, run);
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
      if (current) buildInto(root as HTMLElement, current);
      // Only now: the initial about:blank page also fires unload when the real document replaces it.
      opened.addEventListener(
        "unload",
        () => {
          stopRun();
          if (win === opened) win = undefined;
        },
        { once: true },
      );
    },
    { once: true },
  );
}

function buildInto(root: HTMLElement, run: BulkRun): void {
  const doc = root.ownerDocument;
  const title = el(doc, "h1", undefined, "font-size: 1.1em; margin: 0 0 4px 0;");
  title.id = "aiops-bulk-title";
  const status = el(doc, "div", undefined, "margin: 0 0 6px 0;");
  status.id = "aiops-bulk-status";
  const from = el(doc, "div", undefined, "opacity: 0.7;");
  from.hidden = true;
  const stop = button(doc, "Stop", () => stopRun());
  const rows = el(doc, "div");
  rows.id = "aiops-bulk-rows";
  root.replaceChildren(title, status, from, stop, rows);
  run.parts = { title, status, from, stop, rows };
  for (const item of run.items) {
    const row = el(doc, "div", undefined, "margin-bottom: 12px;");
    row.dataset.itemKey = item.key;
    rows.append(row);
  }
  renderRun(run);
}

function renderRun(run: BulkRun): void {
  const parts = run.parts;
  if (!parts) return;
  const doc = parts.rows.ownerDocument;
  parts.title.textContent = `Assistant: ${ACTION_TITLE[run.kind]} on ${count(run.items.length, "item")}`;
  renderStatus(run, parts);
  parts.stop.hidden = run.finished;
  run.items.forEach((_item, index) => renderRow(run, parts, doc, index));
}

function renderStatus(run: BulkRun, parts: RunParts): void {
  let done = 0;
  let failed = 0;
  let skipped = 0;
  let stopped = 0;
  let settled = 0;
  let from: { model: string; backend: string } | undefined;
  for (const outcome of run.outcomes) {
    if (!outcome) continue;
    settled += 1;
    if (outcome.status === "done") {
      done += 1;
      from ??= { model: outcome.value.model, backend: outcome.value.backend };
    } else if (outcome.status === "error") failed += 1;
    else if (outcome.status === "skipped") skipped += 1;
    else stopped += 1;
  }
  let line: string;
  if (!run.finished) {
    line = `${settled} of ${run.items.length} done`;
    if (failed) line += ` · ${failed} failed`;
    if (skipped) line += ` · ${skipped} skipped`;
  } else {
    line = `${done} done`;
    if (failed) line += ` · ${failed} failed`;
    if (skipped) line += ` · ${skipped} skipped`;
    if (stopped) line += ` · ${stopped} stopped`;
  }
  parts.status.textContent = line;
  if (from) {
    parts.from.hidden = false;
    parts.from.textContent = `From ${from.model} via ${from.backend}.`;
  } else {
    parts.from.hidden = true;
    parts.from.textContent = "";
  }
}

function renderRow(run: BulkRun, parts: RunParts, doc: Document, index: number): void {
  const row = parts.rows.children[index] as HTMLElement | undefined;
  if (!row) return;
  row.replaceChildren();
  row.style.opacity = "";
  row.append(el(doc, "div", run.items[index].getDisplayTitle(), "font-weight: 600;"));
  const outcome = run.outcomes[index];
  if (!outcome) {
    row.append(el(doc, "div", "Running…"));
    return;
  }
  switch (outcome.status) {
    case "skipped":
      row.style.opacity = "0.7";
      row.append(el(doc, "div", `skipped: ${outcome.reason}`));
      break;
    case "error":
      row.append(el(doc, "div", outcome.message, "color: var(--accent-red, #c00); white-space: pre-wrap;"));
      break;
    case "cancelled":
      row.append(el(doc, "div", "Stopped"));
      break;
    case "done":
      renderResult(doc, row, outcome.value);
      break;
  }
}

/** The item's text: the summary, or each tag, collection path or related title on its own line. */
function renderResult(doc: Document, row: HTMLElement, result: ActionResult): void {
  if (result.status === "summary") {
    row.append(el(doc, "div", result.note, "white-space: pre-wrap; user-select: text;"));
    return;
  }
  if (result.status === "tags") {
    const { existing, proposedNew } = result.proposal;
    if (!existing.length && !proposedNew.length) {
      row.append(el(doc, "div", NOTHING_SUGGESTED.tags));
      return;
    }
    for (const tag of existing) row.append(el(doc, "div", tag));
    for (const tag of proposedNew) row.append(el(doc, "div", `${tag} (new tag)`));
    return;
  }
  if (result.status === "collections") {
    if (!result.suggestions.length) {
      row.append(el(doc, "div", NOTHING_SUGGESTED.collections));
      return;
    }
    for (const suggestion of result.suggestions) row.append(el(doc, "div", suggestion.path));
    return;
  }
  if (!result.suggestions.length) {
    row.append(el(doc, "div", NOTHING_SUGGESTED.related));
    return;
  }
  for (const suggestion of result.suggestions) row.append(el(doc, "div", suggestion.title));
}
