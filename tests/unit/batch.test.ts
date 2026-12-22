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
