import { describe, expect, it, vi } from "vitest";
import { runValidation, type JobDeps } from "./validation.job";

// C3: a validate job left over from an earlier attempt (e.g. an enqueue that timed out but landed) must not run
// against an import that has been re-validated since. The attempt is importRunSeq, carried as job.data.seq.
describe("runValidation orphan check", () => {
  const deps = (row: object) => {
    const getStream = vi.fn();
    const deleteMany = vi.fn();
    const d = {
      prisma: { import: { findUnique: vi.fn().mockResolvedValue(row) }, importRowError: { deleteMany } },
      storage: { getStream },
      config: {},
    } as unknown as JobDeps;
    return { d, getStream, deleteMany };
  };
  const row = { status: "VALIDATING", importRunSeq: 3, fileKey: "k", headers: [], config: { mappings: [] }, datasetId: "d", dataset: { fields: [] } };

  it("exits before touching errors or the file when the job's seq is not the import's", async () => {
    const { d, getStream, deleteMany } = deps(row);
    await expect(runValidation("i", d, 2)).resolves.toBeUndefined();
    expect(deleteMany).not.toHaveBeenCalled();
    expect(getStream).not.toHaveBeenCalled();
  });

  it("goes on when the seq matches", async () => {
    const { d, getStream, deleteMany } = deps(row);
    await runValidation("i", d, 3).catch(() => undefined); // the stub fails further on; only the start matters
    expect(deleteMany).toHaveBeenCalled();
    expect(getStream).toHaveBeenCalled();
  });
});
