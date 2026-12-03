import type { AgentPlan } from "../../shared/src/index.js";

export interface ModelProvider {
  createPlan(input: {
    instruction: string;
    projectId: string;
  }): Promise<AgentPlan>;
}

/**
 * Model-independent planning facade.
 * Persistence, leases, retries, and events are owned by the durable task store.
 */
export class AgentCore {
  constructor(private readonly model: ModelProvider) {}

  async createPlan(input: {
    instruction: string;
    projectId: string;
  }): Promise<AgentPlan> {
    return this.model.createPlan(input);
  }
}
