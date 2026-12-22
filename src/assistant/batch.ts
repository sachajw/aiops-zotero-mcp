/**
 * Runs a list of jobs a few at a time and reports one outcome per job, in job order, however long
 * each takes. Pure: the jobs and the cancel check come in as arguments; nothing here touches Zotero.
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
    try {
      if (job.skip !== undefined) {
        outcomes[index] = { status: "skipped", reason: job.skip };
      } else if (options.isCancelled()) {
        outcomes[index] = { status: "cancelled" };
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
