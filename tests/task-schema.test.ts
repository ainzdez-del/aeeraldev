import assert from "node:assert/strict";
import test from "node:test";
import { CreateTaskSchema } from "../packages/shared/src/index.js";

test("CreateTaskSchema trims input and defaults source to web", () => {
  const result = CreateTaskSchema.parse({
    projectId: " aeeral-dev ",
    instruction: "  Review the API  "
  });

  assert.equal(result.projectId, "aeeral-dev");
  assert.equal(result.instruction, "Review the API");
  assert.equal(result.source, "web");
});

test("CreateTaskSchema rejects empty and oversized task input", () => {
  assert.equal(CreateTaskSchema.safeParse({
    projectId: "aeeral-dev",
    instruction: "no"
  }).success, false);

  assert.equal(CreateTaskSchema.safeParse({
    projectId: "aeeral-dev",
    instruction: "x".repeat(12_001)
  }).success, false);
});
