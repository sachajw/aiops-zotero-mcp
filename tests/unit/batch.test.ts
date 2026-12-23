import { describe, expect, it, vi } from "vitest";
import { type BatchJob, planBulkApply, runBatch } from "../../src/assistant/batch.js";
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

  it("asks skipNow when a job's turn comes, and skips it with that reason without running it", async () => {
    let busy = false;
    const ran: number[] = [];
    const job = (n: number) => ({
      skipNow: () => (busy && n === 2 ? "already running" : undefined),
      run: async () => {
        ran.push(n);
        busy = true; // job 2 becomes busy only after it was queued
        return n;
      },
    });
    const out = await runBatch([job(1), job(2), job(3)], { concurrency: 1, isCancelled: () => false });
    expect(out).toEqual([{ status: "done", value: 1 }, { status: "skipped", reason: "already running" }, { status: "done", value: 3 }]);
    expect(ran).toEqual([1, 3]);
  });

  it("reports cancelled rather than skipped once isCancelled() is true", async () => {
    const skipNow = vi.fn(() => "already running");
    const out = await runBatch([{ skipNow, run: async () => 1 }], { concurrency: 1, isCancelled: () => true });
    expect(out).toEqual([{ status: "cancelled" }]);
    expect(skipNow).not.toHaveBeenCalled();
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
