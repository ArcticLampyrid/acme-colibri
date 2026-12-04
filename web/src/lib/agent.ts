import { createAgent, registerTools } from "@ui-sdk/svelte/agent";

// Steps on controls marked with `data-agent-confirm` (delete, rotate key) are refused,
// so a browser agent can never do them; only a person can.
export function connectAgent() {
  const agent = createAgent();
  return registerTools(agent, { allow: (step) => !step.confirm });
}
