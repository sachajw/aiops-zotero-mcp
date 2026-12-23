/**
 * Planning and running helpers for applying assistant suggestions in bulk. Pure: `planBulkApply`
 * turns ticked suggestions into write-tool calls, `runBatch` runs a list of jobs a few at a time
 * and reports one outcome per job, in job order. Nothing here touches Zotero.
 */
import { CancelledError } from "./transport.js";

export type BatchOutcome<T> =
  | { status: "done"; value: T }
  | { status: "error"; message: string }
  | { status: "skipped"; reason: string }
  | { status: "cancelled" };

export interface BatchJob<T> {
  /** When set, the job isn't run and comes back as skipped. */
  skip?: string;
  /** Asked just before the job would start (after the cancel check): a reason means it isn't run
   * and comes back as skipped with that reason, for conditions that can change while it waits. */
  skipNow?(): string | undefined;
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

export async function runBatch<T>(jobs: readonly BatchJob<T>[], options: BatchOptions): Promise<BatchOutcome<T>[]> {
  const outcomes: BatchOutcome<T>[] = new Array(jobs.length);
  const limit = Math.max(1, Math.floor(options.concurrency) || 1);
  let settled = 0;
  let next = 0;

  const runOne = async (job: BatchJob<T>, index: number): Promise<void> => {
    let late: string | undefined;
    try {
      if (job.skip !== undefined) {
        outcomes[index] = { status: "skipped", reason: job.skip };
      } else if (options.isCancelled()) {
        outcomes[index] = { status: "cancelled" };
      } else if ((late = job.skipNow?.()) !== undefined) {
        outcomes[index] = { status: "skipped", reason: late };
      } else {
        try {
          // The job hands us its stop function here; stopping a running job is the caller's business
          // (it keeps the cancel functions), so runBatch just accepts the hand-off.
          outcomes[index] = { status: "done", value: await job.run(() => {}) };
        } catch (error) {
          outcomes[index] = error instanceof CancelledError
            ? { status: "cancelled" }
            : { status: "error", message: error instanceof Error ? error.message : String(error) };
        }
      }
    } finally {
      settled += 1;
      options.onProgress?.(settled);
    }
  };

  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const index = next;
      next += 1;
      await runOne(jobs[index], index);
    }
  };

  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(limit, jobs.length); i += 1) workers.push(worker());
  await Promise.all(workers);
  return outcomes;
}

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

const BULK_SET_TOOLS: Record<Exclude<BulkKind, "summary">, { tool: string; done(n: number): string }> = {
  tags: { tool: "zotero_set_tags", done: (n) => `Added ${n} tag(s).` },
  collections: { tool: "zotero_set_collections", done: (n) => `Added to ${n} collection(s).` },
  related: { tool: "zotero_set_related", done: (n) => `Linked ${n} related item(s).` },
};

export function planBulkApply(kind: BulkKind, libraryID: number, ticked: readonly Ticked[]): PlannedCall[] {
  const calls: PlannedCall[] = [];

  if (kind === "summary") {
    for (const t of ticked) {
      if (t.note === undefined) continue;
      calls.push({
        tool: "zotero_add_note",
        args: t.standaloneIn && t.standaloneIn.length > 0
          ? { text: t.note, collection_keys: [...t.standaloneIn], library_id: libraryID }
          : { text: t.note, parent_item_key: t.key, library_id: libraryID },
        itemIDs: [t.itemID],
        done: "Saved the summary as a note.",
      });
    }
    return calls;
  }

  // Items ticked for the same sorted, de-duplicated set share one call, in order of first appearance.
  const { tool, done } = BULK_SET_TOOLS[kind];
  const groups = new Map<string, { item_keys: string[]; itemIDs: number[]; add: string[] }>();
  for (const t of ticked) {
    const add = [...new Set(t.add ?? [])].sort();
    if (add.length === 0) continue;
    const group = groups.get(JSON.stringify(add));
    if (group) {
      group.item_keys.push(t.key);
      group.itemIDs.push(t.itemID);
    } else {
      groups.set(JSON.stringify(add), { item_keys: [t.key], itemIDs: [t.itemID], add });
    }
  }
  for (const group of groups.values()) {
    calls.push({
      tool,
      args: { item_keys: group.item_keys, add: group.add, library_id: libraryID },
      itemIDs: group.itemIDs,
      done: done(group.add.length),
    });
  }
  return calls;
}
