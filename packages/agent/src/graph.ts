import crypto from "node:crypto";
import {
  Annotation,
  Command,
  END,
  START,
  StateGraph,
  interrupt,
} from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { pool } from "../../rag/src/db.js";
import { searchRunbooks, type SearchMode } from "../../rag/src/search.js";
import { FAST_MODEL, PRIMARY_MODEL, generateStructuredJson } from "./llm.js";
import { callMcpTool } from "./mcp-client.js";
import {
  EvidenceGradeSchema,
  PlanOutputSchema,
  TriageReportSchema,
  VALID_METRICS,
  VALID_SERVICES,
  type HitlResumePayload,
  type ProposedAction,
  type RetrievedChunkEntry,
  type TokenUsage,
  type ToolCallRequest,
  type ToolTraceEntry,
  type TriageReport,
} from "./types.js";

const MAX_ITERATIONS = 3;

const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  promptTokens: a.promptTokens + b.promptTokens,
  completionTokens: a.completionTokens + b.completionTokens,
  costUsd: Number((a.costUsd + b.costUsd).toFixed(6)),
});

export const TriageAnnotation = Annotation.Root({
  runId: Annotation<string>(),
  alertText: Annotation<string>(),
  ragMode: Annotation<SearchMode>({ reducer: (_, y) => y, default: () => "hybrid" }),
  enableHitl: Annotation<boolean>({ reducer: (_, y) => y, default: () => true }),
  iteration: Annotation<number>({ reducer: (_, y) => y, default: () => 0 }),
  hypothesis: Annotation<string>({ reducer: (_, y) => y, default: () => "" }),
  suspectedServices: Annotation<string[]>({ reducer: (_, y) => y, default: () => [] }),
  pendingToolCalls: Annotation<ToolCallRequest[]>({ reducer: (_, y) => y, default: () => [] }),
  ragQueryHint: Annotation<string>({ reducer: (_, y) => y, default: () => "" }),
  toolTrace: Annotation<ToolTraceEntry[]>({
    reducer: (left, right) => left.concat(right),
    default: () => [],
  }),
  retrievedChunks: Annotation<RetrievedChunkEntry[]>({
    reducer: (_, y) => y,
    default: () => [],
  }),
  evidenceGrade: Annotation<"SUFFICIENT" | "NEEDS_MORE_DATA" | "INSUFFICIENT_ABSTAIN">({
    reducer: (_, y) => y,
    default: () => "NEEDS_MORE_DATA",
  }),
  gradeReasoning: Annotation<string>({ reducer: (_, y) => y, default: () => "" }),
  missingSignals: Annotation<string[]>({ reducer: (_, y) => y, default: () => [] }),
  diagnosis: Annotation<TriageReport | null>({ reducer: (_, y) => y, default: () => null }),
  proposedAction: Annotation<ProposedAction | null>({ reducer: (_, y) => y, default: () => null }),
  humanApproval: Annotation<"PENDING" | "APPROVED" | "REJECTED" | null>({
    reducer: (_, y) => y,
    default: () => null,
  }),
  editedParameters: Annotation<Record<string, string> | null>({
    reducer: (_, y) => y,
    default: () => null,
  }),
  actionExecutionResult: Annotation<unknown>({ reducer: (_, y) => y, default: () => null }),
  tokenUsage: Annotation<TokenUsage>({
    reducer: addUsage,
    default: () => ({ promptTokens: 0, completionTokens: 0, costUsd: 0 }),
  }),
});

export type TriageGraphState = typeof TriageAnnotation.State;

async function writeAuditLog(
  runId: string,
  eventType: string,
  payload: unknown,
  durationMs: number
) {
  await pool.query(
    `INSERT INTO audit_logs (run_id, event_type, payload, duration_ms) VALUES ($1, $2, $3::jsonb, $4)`,
    [runId, eventType, JSON.stringify(payload), durationMs]
  );
}

// 1. PLAN NODE: Choose up to 3 read-only MCP tool calls based on alert + prior evidence
async function planNode(state: TriageGraphState) {
  const nextIteration = state.iteration + 1;

  const systemInstruction = `You are a Principal SRE investigation planner.
Valid services: ${VALID_SERVICES.join(", ")}
Valid Prometheus metrics: ${VALID_METRICS.join(", ")}
Available MCP tools:
1) query_prometheus_metrics { service, metric, windowMinutes }
2) fetch_pod_logs { service, severity: "ALL"|"ERROR"|"WARN"|"FATAL", limit, grepPattern? }
3) get_recent_deployments { service, hoursBack }

Rules:
- Emit 1 to 3 targeted MCP tool calls to gather concrete telemetry. Do NOT repeat identical tool calls already present in prior toolTrace.
- If the alert is clearly outside our infrastructure (e.g. DNS registrar, BGP, third-party vendor outage with no matching internal service), emit an empty toolCalls array [] and explain why in hypothesis.
- Return ONLY JSON matching:
{
  "hypothesis": string,
  "suspectedServices": string[],
  "toolCalls": [ { "tool": "...", "args": { ... } } ],
  "ragQueryHint": string
}`;

  const prompt = `Alert: ${state.alertText}
Iteration: ${nextIteration} of ${MAX_ITERATIONS}
Previous grader feedback: ${state.gradeReasoning || "None (first pass)"}
Previous missing signals: ${JSON.stringify(state.missingSignals)}
Prior tool calls already executed:
${JSON.stringify(state.toolTrace, null, 2)}

Plan the next set of telemetry queries (follow upstream clues if prior logs mention another service like redis, mysql, or orders-api).`;

  const { data, usage } = await generateStructuredJson({
    model: PRIMARY_MODEL,
    systemInstruction,
    prompt,
    schema: PlanOutputSchema,
  });

  return {
    iteration: nextIteration,
    hypothesis: data.hypothesis,
    suspectedServices: data.suspectedServices,
    pendingToolCalls: data.toolCalls,
    ragQueryHint: data.ragQueryHint,
    tokenUsage: usage,
  };
}

// 2. MCP TOOL NODE: Execute planned read-only tools against standalone MCP Server
async function mcpToolNode(state: TriageGraphState) {
  if (state.pendingToolCalls.length === 0) {
    return { toolTrace: [] };
  }

  const results: ToolTraceEntry[] = await Promise.all(
    state.pendingToolCalls.map(async (call) => {
      const outcome = await callMcpTool(call.tool, call.args as Record<string, unknown>);
      const entry: ToolTraceEntry = {
        iteration: state.iteration,
        tool: call.tool,
        args: call.args as Record<string, unknown>,
        result: outcome.result,
        isError: outcome.isError,
        latencyMs: outcome.latencyMs,
      };
      await writeAuditLog(state.runId, "MCP_TOOL_CALL", entry, outcome.latencyMs);
      return entry;
    })
  );

  return { toolTrace: results, pendingToolCalls: [] };
}

// 3. HYBRID RAG NODE: Enrich query with concrete error codes from MCP logs before searching
async function retrieveRunbooksNode(state: TriageGraphState) {
  const t0 = performance.now();

  const extractedErrorSignals: string[] = [];
  for (const entry of state.toolTrace) {
    const r = entry.result as Record<string, unknown> | null;
    if (entry.tool === "fetch_pod_logs" && r && Array.isArray(r.logs)) {
      for (const log of r.logs as Array<{ errorCode?: string; message?: string }>) {
        if (log.errorCode) extractedErrorSignals.push(log.errorCode);
        if (log.message) extractedErrorSignals.push(log.message.slice(0, 120)); // doubt
      }
    }
  }

  const enrichedQuery = [
    state.ragQueryHint || state.alertText,
    ...extractedErrorSignals.slice(0, 4),
  ]
    .filter(Boolean)
    .join(" ");

  const rawResults = await searchRunbooks(enrichedQuery, {
    mode: state.ragMode,
    limit: 5,
  });

  const chunks: RetrievedChunkEntry[] = rawResults.map((r) => ({
    docId: r.docId,
    title: r.title,
    sectionHeading: r.sectionHeading,
    serviceTag: r.serviceTag,
    content: r.content,
    score: r.score,
  }));

  await writeAuditLog(
    state.runId,
    "RAG_RETRIEVAL",
    {
      mode: state.ragMode,
      query: enrichedQuery,
      topDocs: chunks.map((c) => `${c.docId} §${c.sectionHeading} (${c.score.toFixed(4)})`),
    },
    Math.round(performance.now() - t0)
  );

  return { retrievedChunks: chunks };
}

// 4. EVIDENCE GRADER NODE: Verify telemetry + runbooks actually explain the alert
async function gradeEvidenceNode(state: TriageGraphState) {
  const systemInstruction = `You are a strict SRE evidence auditor. Decide whether the gathered telemetry and retrieved runbooks are sufficient to diagnose the incident without guessing.

Grading rules:
- Return "SUFFICIENT" ONLY if actual telemetry anomalies/logs corroborate the alert AND a retrieved runbook directly matches the observed failure mechanism.
- Return "NEEDS_MORE_DATA" if telemetry points to an unchecked upstream service (e.g., api-gateway timed out calling orders-api, or checkout-service hit Redis OOM so we should check redis or recent deployments) AND iteration < ${MAX_ITERATIONS}.
- Return "INSUFFICIENT_ABSTAIN" if there are NO corroborating telemetry anomalies/logs for the alert (e.g. out-of-scope external DNS/BGP/hardware issue or healthy services) OR iteration >= ${MAX_ITERATIONS} and root cause is still unsupported.

Return ONLY JSON:
{
  "grade": "SUFFICIENT" | "NEEDS_MORE_DATA" | "INSUFFICIENT_ABSTAIN",
  "reasoning": string,
  "missingSignals": string[],
  "nextTargetService": "${VALID_SERVICES.join('" | "')}" | null
}`;

  const prompt = `Alert: ${state.alertText}
Current iteration: ${state.iteration} / ${MAX_ITERATIONS}

Telemetry collected so far:
${JSON.stringify(state.toolTrace, null, 2)}

Top retrieved runbook chunks:
${JSON.stringify(
  state.retrievedChunks.map((c) => ({
    docId: c.docId,
    title: c.title,
    section: c.sectionHeading,
    score: c.score,
    content: c.content,
  })),
  null,
  2
)}`;

  const { data, usage } = await generateStructuredJson({
    model: FAST_MODEL,
    systemInstruction,
    prompt,
    schema: EvidenceGradeSchema,
  });
 
  // Enforce hard iteration cap deterministically
  let finalGrade = data.grade;
  if (finalGrade === "NEEDS_MORE_DATA" && state.iteration >= MAX_ITERATIONS) {
    finalGrade = state.toolTrace.length > 0 ? "SUFFICIENT" : "INSUFFICIENT_ABSTAIN";
  }

  return {
    evidenceGrade: finalGrade,
    gradeReasoning: data.reasoning,
    missingSignals: data.missingSignals,
    tokenUsage: usage,
  };
}

// 5. SYNTHESIZE NODE: Produce strictly cited RCA or explicit AbstentionReport
async function synthesizeNode(state: TriageGraphState) {
  const validDocIds = new Set(state.retrievedChunks.map((c) => c.docId));

  if (state.evidenceGrade === "INSUFFICIENT_ABSTAIN") {
    const abstainedReport: TriageReport = {
      status: "ABSTAINED",
      severity: "UNKNOWN",
      confidence: 0,
      rootCause: `Insufficient grounded evidence to diagnose this incident safely. ${state.gradeReasoning}`,
      evidenceTimeline: state.toolTrace.map((t) => ({
        source: `MCP:${t.tool}`,
        finding: `Checked ${JSON.stringify(t.args)} — no matching root-cause anomaly confirmed.`,
      })),
      mitigationSteps: [
        "Escalate to on-call SRE for manual investigation outside automated telemetry fixtures.",
      ],
      citations: [],
      missingSignals:
        state.missingSignals.length > 0
          ? state.missingSignals
          : ["No matching internal telemetry anomaly or verified runbook found."],
      proposedAction: null,
    };

    await pool.query(
      `UPDATE triage_runs SET status = $2, diagnosis_json = $3::jsonb, total_tokens = $4, estimated_cost_usd = $5 WHERE id = $1`,
      [
        state.runId,
        "ABSTAINED",
        JSON.stringify(abstainedReport),
        state.tokenUsage.promptTokens + state.tokenUsage.completionTokens,
        state.tokenUsage.costUsd,
      ]
    );

    return { diagnosis: abstainedReport, proposedAction: null };
  }

  const systemInstruction = `You are a Principal SRE writing a structured, strictly grounded Root Cause Analysis (RCA).
Rules:
1. Ground EVERY claim strictly in the provided MCP telemetry and retrieved runbook chunks.
2. Cite runbooks using exact format "[RB-XX §Section Name]" ONLY from these retrieved docIds: ${Array.from(validDocIds).join(", ")}.
3. If a recent bad deployment clearly triggered the outage, populate "proposedAction" with actionType "CREATE_ROLLBACK_PR" (include revertCommit and releaseId in parameters). If scaling or escalation is more appropriate, use "SCALE_DEPLOYMENT" or "CREATE_JIRA_INCIDENT". Always set requiresHumanApproval: true.
4. Return ONLY valid JSON matching:
{
  "status": "COMPLETED",
  "severity": "SEV-1" | "SEV-2" | "SEV-3",
  "confidence": number (0 to 1),
  "rootCause": string,
  "evidenceTimeline": [{ "source": string, "finding": string }],
  "mitigationSteps": string[],
  "citations": string[],
  "missingSignals": string[],
  "proposedAction": {
    "actionType": "CREATE_ROLLBACK_PR" | "SCALE_DEPLOYMENT" | "CREATE_JIRA_INCIDENT",
    "targetService": "${VALID_SERVICES.join('" | "')}",
    "summary": string,
    "parameters": Record<string, string>,
    "requiresHumanApproval": true
  } | null
}`;

  const prompt = `Alert: ${state.alertText}

MCP Telemetry Collected:
${JSON.stringify(state.toolTrace, null, 2)}

Retrieved Runbook Chunks:
${JSON.stringify(state.retrievedChunks, null, 2)}`;

  const { data, usage } = await generateStructuredJson({
    model: PRIMARY_MODEL,
    systemInstruction,
    prompt,
    schema: TriageReportSchema,
  });

  // Deterministic post-validation: strip any hallucinated citation docIds
  const verifiedCitations = data.citations.filter((cite) =>
    Array.from(validDocIds).some((id) => cite.includes(id))
  );
  const finalReport: TriageReport = {
    ...data,
    citations: verifiedCitations,
  };

  const mergedUsage = addUsage(state.tokenUsage, usage);
  const nextStatus =
    finalReport.proposedAction && state.enableHitl ? "AWAITING_APPROVAL" : "COMPLETED";

  await pool.query(
    `UPDATE triage_runs
     SET status = $2,
         diagnosis_json = $3::jsonb,
         proposed_action = $4::jsonb,
         total_tokens = $5,
         estimated_cost_usd = $6
     WHERE id = $1`,
    [
      state.runId,
      nextStatus,
      JSON.stringify(finalReport),
      finalReport.proposedAction ? JSON.stringify(finalReport.proposedAction) : null,
      mergedUsage.promptTokens + mergedUsage.completionTokens,
      mergedUsage.costUsd,
    ]
  );

  return {
    diagnosis: finalReport,
    proposedAction: finalReport.proposedAction,
    humanApproval: finalReport.proposedAction && state.enableHitl ? "PENDING" : null,
    tokenUsage: usage,
  };
}

// 6. HITL APPROVAL NODE: Durable Postgres interrupt — pauses until human approves/rejects
async function hitlApprovalNode(state: TriageGraphState) {
  const resumeValue = interrupt({
    runId: state.runId,
    proposedAction: state.proposedAction,
    message: "Human approval required before invoking MCP remediation write tool.",
  }) as HitlResumePayload;

  return {
    humanApproval: resumeValue.decision,
    editedParameters: resumeValue.editedParameters ?? null,
  };
}

// 7. EXECUTE ACTION NODE: Invokes HITL-gated MCP write tool only if APPROVED
async function executeActionNode(state: TriageGraphState) {
  if (!state.proposedAction || state.humanApproval !== "APPROVED") {
    await pool.query(
      `UPDATE triage_runs SET status = 'COMPLETED', approval_decision = 'REJECTED' WHERE id = $1`,
      [state.runId]
    );
    await writeAuditLog(
      state.runId,
      "HITL_DECISION",
      { decision: "REJECTED", proposedAction: state.proposedAction },
      0
    );
    return {
      actionExecutionResult: {
        status: "SKIPPED",
        reason: "Human reviewer rejected the proposed remediation action.",
      },
    };
  }

  const finalParams = {
    ...state.proposedAction.parameters,
    ...(state.editedParameters ?? {}),
  };

  const outcome = await callMcpTool("execute_remediation_action", {
    runId: state.runId,
    actionType: state.proposedAction.actionType,
    targetService: state.proposedAction.targetService,
    parameters: finalParams,
  });

  await pool.query(`UPDATE triage_runs SET status = 'COMPLETED' WHERE id = $1`, [state.runId]);

  return { actionExecutionResult: outcome.result };
}

// Conditional routing functions
function routeAfterGrading(state: TriageGraphState) {
  if (state.evidenceGrade === "NEEDS_MORE_DATA" && state.iteration < MAX_ITERATIONS) {
    return "plan_node";
  }
  return "synthesize_node";
}

function routeAfterSynthesis(state: TriageGraphState) {
  if (state.enableHitl && state.proposedAction !== null) {
    return "hitl_approval_node";
  }
  return END;
}

// Singleton compiled graph with PostgresSaver
let compiledGraphPromise: ReturnType<typeof buildCompiledGraph> | null = null;

async function buildCompiledGraph() {
  const checkpointer = new PostgresSaver(pool);
  await checkpointer.setup();

  const builder = new StateGraph(TriageAnnotation)
    .addNode("plan_node", planNode)
    .addNode("mcp_tool_node", mcpToolNode)
    .addNode("retrieve_runbooks_node", retrieveRunbooksNode)
    .addNode("grade_evidence_node", gradeEvidenceNode)
    .addNode("synthesize_node", synthesizeNode)
    .addNode("hitl_approval_node", hitlApprovalNode)
    .addNode("execute_action_node", executeActionNode)
    .addEdge(START, "plan_node")
    .addEdge("plan_node", "mcp_tool_node")
    .addEdge("mcp_tool_node", "retrieve_runbooks_node")
    .addEdge("retrieve_runbooks_node", "grade_evidence_node")
    .addConditionalEdges("grade_evidence_node", routeAfterGrading, [
      "plan_node",
      "synthesize_node",
    ])
    .addConditionalEdges("synthesize_node", routeAfterSynthesis, [
      "hitl_approval_node",
      END,
    ])
    .addEdge("hitl_approval_node", "execute_action_node")
    .addEdge("execute_action_node", END);

  return builder.compile({ checkpointer });
}

export async function getTriageGraph() {
  if (!compiledGraphPromise) {
    compiledGraphPromise = buildCompiledGraph();
  }
  return compiledGraphPromise;
}

export async function createTriageRunRow(alertText: string): Promise<string> {
  const runId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO triage_runs (id, thread_id, alert_input, status) VALUES ($1, $2, $3, 'RUNNING')`,
    [runId, runId, alertText]
  );
  return runId;
}

export async function resumeTriageRun(runId: string, payload: HitlResumePayload) {
  await pool.query(
    `UPDATE triage_runs SET approval_decision = $2 WHERE id = $1`,
    [runId, payload.decision]
  );

  const graph = await getTriageGraph();
  return graph.invoke(new Command({ resume: payload }), {
    configurable: { thread_id: runId },
  });
}