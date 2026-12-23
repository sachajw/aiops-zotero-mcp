/**
 * The bulk window's drawing: the title, the status line, the Stop button while the run is in
 * flight, the blocks' tick boxes and the finished run's Select all, Select none, apply button and
 * Discard, the apply's line under each block it reached, and
 * one block per item, drawn from the run's view (bulk.ts owns the run and tells this module when
 * to draw; a block is redrawn only when what it shows has changed, so ticks survive progress). Model and document text is rendered with textContent only: this is a
 * privileged window, so it must never be parsed as markup.
 */
import { type BatchOutcome } from "../assistant/batch.js";
import { count } from "../zotero/library.js";
import { type ActionKind, type ActionResult } from "./actions.js";
import { button, checkbox, el } from "./dom.js";
import { deleteState, states } from "./state.js";

const ACTION_TITLE: Record<ActionKind, string> = {
  summary: "Summarise",
  tags: "Suggest tags",
  collections: "Suggest collection",
  related: "Suggest related",
};

/** The apply button's label per action. */
const APPLY_LABEL: Record<ActionKind, string> = {
  summary: "Save ticked as notes",
  tags: "Add ticked tags",
  collections: "Add to ticked",
  related: "Link ticked",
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
  /** True while the ticked suggestions are being applied: the status line reads Applying…. */
  applying: boolean;
  /** True once an apply has ended: the boxes and the buttons that act on them are disabled. */
  applied: boolean;
  /** Per item, the apply's line for it once there is one (the result, or why it was left out). */
  lines: (string | undefined)[];
}

/** What the window's buttons do; bulk.ts owns the run, so it owns the actions. */
export interface BulkHandlers {
  onStop(): void;
  onApply(): void;
}

/** One tickable suggestion in a block: the box drawn for it and the value it carries. */
interface Box {
  input: HTMLInputElement;
  /** Tags: the tag. Collections and related: the target's key. Summary: the note's text. */
  value: string;
}

interface Parts {
  title: HTMLElement;
  status: HTMLElement;
  from: HTMLElement;
  /** The Stop button while the run is in flight; Select all, Select none and Discard once it has finished. */
  controls: HTMLElement;
  rows: HTMLElement;
  /** Per item, the boxes its block currently shows; rebuilt only when the row is redrawn. */
  boxes: Box[][];
  /** Per item, the element showing its apply line, while its block has one. */
  lines: (HTMLElement | undefined)[];
  handlers: BulkHandlers;
  /** Per item, what its block was last drawn from (see rowSignature); a row whose signature is
   * unchanged isn't redrawn, so boxes ticked in finished rows survive later rows' progress. */
  drawn: unknown[];
}

/** The elements each run drew into; dropped when the window closes, so the closed document can go. */
const parts = new WeakMap<BulkRunView, Parts>();

/** Build the window's skeleton for the run into #root and draw it. */
export function buildInto(root: HTMLElement, run: BulkRunView, handlers: BulkHandlers): void {
  const doc = root.ownerDocument;
  const title = el(doc, "h1", undefined, "font-size: 1.1em; margin: 0 0 4px 0;");
  title.id = "aiops-bulk-title";
  const status = el(doc, "div", undefined, "margin: 0 0 6px 0;");
  status.id = "aiops-bulk-status";
  const from = el(doc, "div", undefined, "opacity: 0.7;");
  from.hidden = true;
  const controls = el(doc, "div");
  controls.append(button(doc, "Stop", handlers.onStop));
  const rows = el(doc, "div");
  rows.id = "aiops-bulk-rows";
  root.replaceChildren(title, status, from, controls, rows);
  for (const item of run.items) {
    const row = el(doc, "div", undefined, "margin-bottom: 12px;");
    row.dataset.itemKey = item.key;
    rows.append(row);
  }
  // Ticking a box changes whether the apply button has anything to apply.
  rows.addEventListener("change", () => {
    const p = parts.get(run);
    if (p && run.finished) renderFinishedControls(run, p, doc);
  });
  parts.set(run, {
    title,
    status,
    from,
    controls,
    rows,
    boxes: run.items.map(() => []),
    lines: run.items.map(() => undefined),
    handlers,
    drawn: run.items.map(() => undefined),
  });
  renderRun(run);
}

/** Forget the run's elements: called when the window closes, so no further drawing reaches it. */
export function releaseRun(run: BulkRunView | undefined): void {
  if (run) parts.delete(run);
}

/** What is ticked in a finished run, one entry per item with at least one box ticked: the input Task 6's apply step plans with. */
export interface TickedRow {
  itemID: number;
  key: string;
  /** Summary: the note's text. Tags, collections, related: the ticked values, in row order. */
  value: string[];
}

/** The ticked boxes of the run's drawn blocks, in selection order; items with nothing ticked are left out. */
export function tickedOf(run: BulkRunView): TickedRow[] {
  const p = parts.get(run);
  if (!p) return [];
  const ticked: TickedRow[] = [];
  run.items.forEach((item, index) => {
    const value = (p.boxes[index] ?? []).filter((box) => box.input.checked).map((box) => box.value);
    if (value.length) ticked.push({ itemID: item.id, key: item.key, value });
  });
  return ticked;
}

export function renderRun(run: BulkRunView): void {
  const p = parts.get(run);
  if (!p) return;
  const doc = p.rows.ownerDocument;
  p.title.textContent = `Assistant: ${ACTION_TITLE[run.kind]} on ${count(run.items.length, "item")}`;
  renderStatus(run, p);
  // The rows first: what the finished controls show depends on the boxes the rows now contain.
  run.items.forEach((_item, index) => {
    renderRow(run, p, doc, index);
    renderLine(run, p, doc, index);
  });
  if (run.finished) renderFinishedControls(run, p, doc);
}

/** The apply's line under the block, and the block's boxes disabled once applying has begun. */
function renderLine(run: BulkRunView, p: Parts, doc: Document, index: number): void {
  const locked = run.applying || run.applied;
  for (const box of p.boxes[index] ?? []) box.input.disabled = locked;
  const text = run.lines[index];
  if (text === undefined) return;
  let line = p.lines[index];
  if (!line) {
    line = el(doc, "div", undefined, "margin-top: 4px; font-style: italic;");
    p.lines[index] = line;
    (p.rows.children[index] as HTMLElement | undefined)?.append(line);
  }
  line.textContent = text;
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
  p.status.textContent = run.applying ? "Applying…" : line;
  if (from) {
    p.from.hidden = false;
    p.from.textContent = `From ${from.model} via ${from.backend}.`;
  } else {
    p.from.hidden = true;
    p.from.textContent = "";
  }
}

/** What a row shows, as a value that compares equal while the row's drawing would be the same.
 * A done row is keyed on its result object, which stays the same when runBatch's outcomes are
 * assigned over the run's at the end (they are new objects carrying the same value). */
function rowSignature(run: BulkRunView, index: number): unknown {
  const outcome = run.outcomes[index];
  if (!outcome) return run.started[index] ? "running" : "queued";
  switch (outcome.status) {
    case "done":
      return outcome.value;
    case "error":
      return `error:${outcome.message}`;
    case "skipped":
      return `skipped:${outcome.reason}`;
    case "cancelled":
      return "cancelled";
  }
}

function renderRow(run: BulkRunView, p: Parts, doc: Document, index: number): void {
  const row = p.rows.children[index] as HTMLElement | undefined;
  if (!row) return;
  const signature = rowSignature(run, index);
  if (p.drawn[index] !== undefined && p.drawn[index] === signature) return;
  p.drawn[index] = signature;
  const boxes: Box[] = [];
  p.boxes[index] = boxes;
  p.lines[index] = undefined; // replaceChildren below removes it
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
      renderResult(doc, row, outcome.value, boxes);
      break;
  }
}

/** The item's result: the summary text with a Save as note box, or one box per tag, collection
 * path or related item, with the pane's labels and defaults. */
function renderResult(doc: Document, row: HTMLElement, result: ActionResult, boxes: Box[]): void {
  if (result.status === "summary") {
    row.append(el(doc, "div", result.note, "white-space: pre-wrap; user-select: text;"));
    const save = checkbox(doc, "Save as note", true);
    boxes.push({ input: save.input, value: result.note });
    row.append(save.row);
    return;
  }
  if (result.status === "tags") {
    const { existing, proposedNew } = result.proposal;
    if (!existing.length && !proposedNew.length) {
      row.append(el(doc, "div", NOTHING_SUGGESTED.tags));
      return;
    }
    for (const tag of existing) {
      const box = checkbox(doc, tag, true);
      boxes.push({ input: box.input, value: tag });
      row.append(box.row);
    }
    for (const tag of proposedNew) {
      const box = checkbox(doc, tag, false, "(new tag)");
      boxes.push({ input: box.input, value: tag });
      row.append(box.row);
    }
    return;
  }
  if (result.status === "collections") {
    if (!result.suggestions.length) {
      row.append(el(doc, "div", NOTHING_SUGGESTED.collections));
      return;
    }
    result.suggestions.forEach((suggestion, i) => {
      const box = checkbox(doc, suggestion.path, i === 0, suggestion.reason ? `: ${suggestion.reason}` : "");
      boxes.push({ input: box.input, value: suggestion.key });
      row.append(box.row);
    });
    return;
  }
  if (!result.suggestions.length) {
    row.append(el(doc, "div", NOTHING_SUGGESTED.related));
    return;
  }
  for (const suggestion of result.suggestions) {
    const box = checkbox(doc, suggestion.title, false, suggestion.reason ? `: ${suggestion.reason}` : "");
    boxes.push({ input: box.input, value: suggestion.key });
    row.append(box.row);
  }
}

/** The finished run's buttons: Select all, Select none and the apply button when anything can be
 * ticked (the apply button only while something is ticked; all three disabled once applying has
 * begun), and Discard while at least one item's pane still shows this run's result (disabled while
 * applying). */
function renderFinishedControls(run: BulkRunView, p: Parts, doc: Document): void {
  p.controls.replaceChildren();
  const locked = run.applying || run.applied;
  if (p.boxes.some((boxes) => boxes.length > 0)) {
    const select = (checked: boolean) => () => {
      setAllBoxes(p, checked);
      renderFinishedControls(run, p, doc);
    };
    const anyTicked = p.boxes.some((boxes) => boxes.some((box) => box.input.checked));
    p.controls.append(button(doc, "Select all", select(true), locked));
    p.controls.append(button(doc, "Select none", select(false), locked));
    p.controls.append(button(doc, APPLY_LABEL[run.kind], p.handlers.onApply, locked || !anyTicked));
  }
  const stored = run.items.some((item, index) => {
    const outcome = run.outcomes[index];
    return outcome?.status === "done" && states.get(item.id) === outcome.value;
  });
  if (stored) p.controls.append(button(doc, "Discard", () => discard(run, p), run.applying));
}

function setAllBoxes(p: Parts, checked: boolean): void {
  for (const boxes of p.boxes) for (const box of boxes) box.input.checked = checked;
}

/** Discard: forget the pane state of every item whose pane still shows this run's result (the very
 * object the job stored), then leave the window its title and a Discarded. status line. */
function discard(run: BulkRunView, p: Parts): void {
  run.items.forEach((item, index) => {
    const outcome = run.outcomes[index];
    if (outcome?.status === "done" && states.get(item.id) === outcome.value) deleteState(item.id);
  });
  p.status.textContent = "Discarded.";
  p.from.hidden = true;
  p.from.textContent = "";
  p.controls.replaceChildren();
  p.rows.replaceChildren();
  p.boxes = run.items.map(() => []);
  p.lines = run.items.map(() => undefined);
  p.drawn = run.items.map(() => undefined);
}
