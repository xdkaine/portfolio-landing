import assert from "node:assert/strict";
import test from "node:test";
import { uniqueConflictResponse } from "./uniqueConflict";

test("duplicate records identify only the conflicting field known to Prisma", async () => {
  const indexed = (index: string) => ({ driverAdapterError: { cause: { constraint: { index } } } });
  for (const [meta, expected] of [
    [indexed("projects_number_key"), /project number/],
    [indexed("posts_slug_key"), /URL slug/],
    [{ target: ["number"] }, /project number/],
    [{ target: ["slug"] }, /URL slug/],
    [indexed("unrelated_key"), /^A record with that value already exists\.$/],
  ] as const) {
    const response = uniqueConflictResponse({ code: "P2002", meta });
    assert.equal(response?.status, 409);
    assert.match((await response.json()).error, expected);
  }
  assert.equal(uniqueConflictResponse({ code: "P2025" }), null);
});
