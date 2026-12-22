/**
 * The bulk window's drawing: the title, the status line, the Stop button and one block per item,
 * redrawn from the run's view on every change (bulk.ts owns the run and tells this module when to
 * draw). Model and document text is rendered with textContent only: this is a privileged window,
 * so it must never be parsed as markup.
 */
import { type BatchOutcome } from "../assistant/batch.js";
import { count } from "../zotero/library.js";
import { type ActionKind, type ActionResult } from "./actions.js";
import { button, el } from "./dom.js";

const ACTION_TITLE: Record<ActionKind, string> = {
  summary: "Summarise",
  tags: "Suggest tags",
  collections: "Suggest collection",
  related: "Suggest related",
};

/** The pane's wording for a result with nothing to suggest. */
const NOTHING_SUGGESTED: Record<Exclude<ActionKind, "summary">, string> = {
  tags: "No tags to add: the suggestions were all tags the item already has.",
  collections: "No suggestions: nothing fitted better than where it already is.",
  related: "No related items found among the candidates (items in the same collections, with the same tags, or with similar titles).",
};

/** What the drawing needs from a run; the run in bulk.ts satisfies it. */
export interface BulkRunView {
  kind: ActionKind;
  items: ZoteroAPI.Item[];
  /** Undefined while the job hasn't settled; when the batch ends, runBatch's outcomes are
   * assigned over it, adding the jobs it cancelled before they started. */
  outcomes: (BatchOutcome<ActionResult> | undefined)[];
  /** True once the job itself has begun: an unsettled row reads Running…, not Queued. */
  started: boolean[];
  finished: boolean;
}

interface Parts {
  title: HTMLElement;
  status: HTMLElement;
  from: HTMLElement;
  stop: HTMLButtonElement;
  rows: HTMLElement;
}

/** The elements each run drew into; dropped when the window closes, so the closed document can go. */
const parts = new WeakMap<BulkRunView, Parts>();

/** Build the window's skeleton for the run into #root and draw it. */
export function buildInto(root: HTMLElement, run: BulkRunView, onStop: () => void): void {
  const doc = root.ownerDocument;
  const title = el(doc, "h1", undefined, "font-size: 1.1em; margin: 0 0 4px 0;");
  title.id = "aiops-bulk-title";
  const status = el(doc, "div", undefined, "margin: 0 0 6px 0;");
  status.id = "aiops-bulk-status";
  const from = el(doc, "div", undefined, "opacity: 0.7;");
  from.hidden = true;
  const stop = button(doc, "Stop", onStop);
  const rows = el(doc, "div");
  rows.id = "aiops-bulk-rows";
  root.replaceChildren(title, status, from, stop, rows);
  for (const item of run.items) {
    const row = el(doc, "div", undefined, "margin-bottom: 12px;");
    row.dataset.itemKey = item.key;
    rows.append(row);
  }
  parts.set(run, { title, status, from, stop, rows });
  renderRun(run);
}

/** Forget the run's elements: called when the window closes, so no further drawing reaches it. */
export function releaseRun(run: BulkRunView | undefined): void {
  if (run) parts.delete(run);
}

export function renderRun(run: BulkRunView): void {
  const p = parts.get(run);
  if (!p) return;
  const doc = p.rows.ownerDocument;
  p.title.textContent = `Assistant: ${ACTION_TITLE[run.kind]} on ${count(run.items.length, "item")}`;
  renderStatus(run, p);
  // Stop is only for a run in progress: gone once the run has finished.
  if (run.finished) p.stop.remove();
  run.items.forEach((_item, index) => renderRow(run, p, doc, index));
}

function renderStatus(run: BulkRunView, p: Parts): void {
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
  p.status.textContent = line;
  if (from) {
    p.from.hidden = false;
    p.from.textContent = `From ${from.model} via ${from.backend}.`;
  } else {
    p.from.hidden = true;
    p.from.textContent = "";
  }
}

function renderRow(run: BulkRunView, p: Parts, doc: Document, index: number): void {
  const row = p.rows.children[index] as HTMLElement | undefined;
  if (!row) return;
  row.replaceChildren();
  row.style.opacity = "";
  row.append(el(doc, "div", run.items[index].getDisplayTitle(), "font-weight: 600;"));
  const outcome = run.outcomes[index];
  if (!outcome) {
    row.append(el(doc, "div", run.started[index] ? "Running…" : "Queued"));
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
