import assert from "node:assert/strict";
import test from "node:test";
import { AgentCore } from "../packages/agent-core/src/agent.js";
import type { AgentPlan } from "../packages/shared/src/index.js";

test("AgentCore delegates planning to the configured model provider", async () => {
  const expected: AgentPlan = {
    summary: "Review and improve the API",
    steps: [{
      id: "inspect",
      description: "Inspect the API and report verified findings.",
      requiresApproval: false
    }]
  };
  let received: { instruction: string; projectId: string } | undefined;

  const core = new AgentCore({
    async createPlan(input) {
      received = input;
      return expected;
    }
  });

  const result = await core.createPlan({
    instruction: "Review the API",
    projectId: "aeeral-dev"
  });

  assert.deepEqual(received, {
    instruction: "Review the API",
    projectId: "aeeral-dev"
  });
  assert.deepEqual(result, expected);
});
