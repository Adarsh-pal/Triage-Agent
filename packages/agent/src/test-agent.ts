import { pool } from "../../rag/src/db.js";
import {
  createTriageRunRow,
  getTriageGraph,
  resumeTriageRun,
} from "./graph.js";

async function runScenario(label: string, alertText: string, autoApproveHitl = false) {
  console.log(`\n============================================================`);
  console.log(`SCENARIO: ${label}`);
  console.log(`ALERT: "${alertText}"`);
  const t0 = performance.now();

  const runId = await createTriageRunRow(alertText);
  const graph = await getTriageGraph();
  const config = { configurable: { thread_id: runId } };

  const state = await graph.invoke(
    { runId, alertText, ragMode: "hybrid", enableHitl: true },
    config
  );

  const snapshot = await graph.getState(config);
  const isPausedForHitl = snapshot.next.includes("hitl_approval_node");

  console.log(`Iterations: ${state.iteration} | Tool calls: ${state.toolTrace.length} | Latency: ${Math.round(performance.now() - t0)}ms`);
  console.log(`Tokens: ${state.tokenUsage.promptTokens} in / ${state.tokenUsage.completionTokens} out | Est Cost: $${state.tokenUsage.costUsd.toFixed(5)}`);
  console.log(`Status: ${state.diagnosis?.status} | Severity: ${state.diagnosis?.severity} | Confidence: ${state.diagnosis?.confidence}`);
  console.log(`Root Cause: ${state.diagnosis?.rootCause}`);
  console.log(`Citations: ${JSON.stringify(state.diagnosis?.citations)}`);
  console.log(`Paused at Postgres HITL Checkpoint?: ${isPausedForHitl}`);

  if (isPausedForHitl && state.proposedAction) {
    console.log(`Proposed Action:`, JSON.stringify(state.proposedAction));
    if (autoApproveHitl) {
      console.log(`--> Simulating Human APPROVE & Resuming LangGraph Thread...`);
      const resumed = await resumeTriageRun(runId, { decision: "APPROVED" });
      console.log(`MCP Remediation Execution Result:`, JSON.stringify(resumed.actionExecutionResult));
    }
  }
}

async function main() {
  await runScenario(
    "1. Checkout 500s (Redis OOM + HITL Approve/Resume)",
    "Checkout service error_rate_5xx spiked above 17% with elevated latency in prod. Customers cannot complete checkout.",
    true
  );

  await runScenario(
    "2. Multi-Hop Cascade (API Gateway 504 -> Orders API -> MySQL Lock Wait)",
    "API gateway /v1/overview is throwing 504 Gateway Timeouts with p99 latency > 4500ms.",
    false
  );

  await runScenario(
    "3. Out-of-Scope Abstention Trap (DNS Registrar / BGP)",
    "Users across Europe report our corporate domain expired at GoDaddy registrar and upstream ISP BGP routes are blackholed.",
    false
  );

  await pool.end();
}

main().catch((err) => {
  console.error("Agent test failed:", err);
  process.exit(1);
});