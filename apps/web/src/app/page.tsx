"use client";

import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";

interface ToolTraceEntry {
  iteration: number;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  latencyMs: number;
}

interface RetrievedChunk {
  docId: string;
  title: string;
  sectionHeading: string;
  serviceTag: string;
  content: string;
  score: number;
}

interface ProposedAction {
  actionType: "CREATE_ROLLBACK_PR" | "SCALE_DEPLOYMENT" | "CREATE_JIRA_INCIDENT";
  targetService: string;
  summary: string;
  parameters: Record<string, string>;
  requiresHumanApproval: true;
}

interface TriageReport {
  status: "COMPLETED" | "ABSTAINED";
  severity: "SEV-1" | "SEV-2" | "SEV-3" | "UNKNOWN";
  confidence: number;
  rootCause: string;
  evidenceTimeline: Array<{ source: string; finding: string }>;
  mitigationSteps: string[];
  citations: string[];
  missingSignals?: string[];
  proposedAction: ProposedAction | null;
}

interface TraceEvent {
  id: string;
  node: string;
  elapsedMs: number;
  summary: string;
  payload?: unknown;
}

const PRESETS = [
  {
    label: "1. Checkout 500s (Redis OOM + Rollback)",
    tag: "Multi-Hop + HITL",
    alert:
      "Checkout service error_rate_5xx spiked above 17% with elevated latency in prod. Customers cannot complete checkout.",
  },
  {
    label: "2. API Gateway 504 Cascade (Orders -> MySQL)",
    tag: "3-Hop Cascade",
    alert:
      "API gateway /v1/overview is throwing 504 Gateway Timeouts with p99 latency > 4500ms.",
  },
  {
    label: "3. Billing Worker Crash Loop (Exit 137)",
    tag: "K8s OOMKilled",
    alert:
      "billing-worker pods keep restarting during monthly invoice generation with 5xx spikes.",
  },
  {
    label: "4. External GoDaddy DNS / BGP Outage",
    tag: "Abstention Trap",
    alert:
      "Users across Europe report our corporate domain expired at GoDaddy registrar and upstream ISP BGP routes are blackholed.",
  },
];

export default function TriageConsolePage() {
  const [alertText, setAlertText] = useState(PRESETS[0].alert);
  const [ragMode, setRagMode] = useState<"hybrid" | "vector_only">("hybrid");
  const [isRunning, setIsRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("IDLE");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [toolTraces, setToolTraces] = useState<ToolTraceEntry[]>([]);
  const [chunks, setChunks] = useState<RetrievedChunk[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<TriageReport | null>(null);

  const [pendingAction, setPendingAction] = useState<ProposedAction | null>(null);
  const [editableParams, setEditableParams] = useState<Record<string, string>>({});
  const [hitlBusy, setHitlBusy] = useState(false);
  const [hitlResult, setHitlResult] = useState<Record<string, unknown> | null>(null);

  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [tokenUsage, setTokenUsage] = useState<{
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
  } | null>(null);

  async function startInvestigation() {
    if (!alertText.trim() || isRunning) return;

    setIsRunning(true);
    setErrorMsg(null);
    setRunId(null);
    setStatus("RUNNING");
    setEvents([]);
    setToolTraces([]);
    setChunks([]);
    setSelectedDocId(null);
    setDiagnosis(null);
    setPendingAction(null);
    setEditableParams({});
    setHitlResult(null);
    setLatencyMs(null);
    setTokenUsage(null);

    try {
      const res = await fetch("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alertText, ragMode }),
      });

      if (!res.ok || !res.body) {
        const err = await res.text();
        throw new Error(err || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const lines = frame.split("\n");
          const eventLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          if (!eventLine || !dataLine) continue;

          const eventName = eventLine.replace("event:", "").trim();
          const data = JSON.parse(dataLine.replace("data:", "").trim());

          if (eventName === "run_started") {
            setRunId(data.runId);
          } else if (eventName === "node_update") {
            const { node, update, elapsedMs } = data;

            if (node === "plan_node") {
              setEvents((prev) => [
                ...prev,
                {
                  id: `${node}-${prev.length}`,
                  node,
                  elapsedMs,
                  summary: `Iteration ${update.iteration}: ${update.hypothesis}`,
                  payload: update.pendingToolCalls,
                },
              ]);
            } else if (node === "mcp_tool_node") {
              const calls: ToolTraceEntry[] = update.toolTrace ?? [];
              setToolTraces((prev) => [...prev, ...calls]);
              setEvents((prev) => [
                ...prev,
                {
                  id: `${node}-${prev.length}`,
                  node,
                  elapsedMs,
                  summary: `Executed ${calls.length} MCP tool call(s): ${calls
                    .map((c) => c.tool)
                    .join(", ")}`,
                  payload: calls,
                },
              ]);
            } else if (node === "retrieve_runbooks_node") {
              const found: RetrievedChunk[] = update.retrievedChunks ?? [];
              setChunks(found);
              setEvents((prev) => [
                ...prev,
                {
                  id: `${node}-${prev.length}`,
                  node,
                  elapsedMs,
                  summary: `Retrieved ${found.length} runbook chunks (${ragMode.toUpperCase()})`,
                  payload: found.map((c) => `${c.docId} §${c.sectionHeading} (${c.score.toFixed(4)})`),
                },
              ]);
            } else if (node === "grade_evidence_node") {
              setEvents((prev) => [
                ...prev,
                {
                  id: `${node}-${prev.length}`,
                  node,
                  elapsedMs,
                  summary: `Evidence Grade: ${update.evidenceGrade} — ${update.gradeReasoning}`,
                },
              ]);
            } else if (node === "synthesize_node" && update.diagnosis) {
              setDiagnosis(update.diagnosis);
              setEvents((prev) => [
                ...prev,
                {
                  id: `${node}-${prev.length}`,
                  node,
                  elapsedMs,
                  summary: `Synthesized ${update.diagnosis.status} report (${update.diagnosis.severity})`,
                },
              ]);
            }
          } else if (eventName === "approval_required") {
            setPendingAction(data.proposedAction);
            setEditableParams({ ...(data.proposedAction.parameters ?? {}) });
            setStatus("AWAITING_APPROVAL");
          } else if (eventName === "done") {
            setStatus(data.status);
            setLatencyMs(data.totalLatencyMs);
            if (data.tokenUsage) setTokenUsage(data.tokenUsage);
          } else if (eventName === "error") {
            setErrorMsg(data.message);
            setStatus("FAILED");
          }
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setStatus("FAILED");
    } finally {
      setIsRunning(false);
    }
  }

  async function handleHitlDecision(decision: "APPROVED" | "REJECTED") {
    if (!runId || hitlBusy) return;
    setHitlBusy(true);
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/triage/${runId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          editedParameters: decision === "APPROVED" ? editableParams : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      setHitlResult(data.actionExecutionResult);
      setStatus("COMPLETED");
      setPendingAction(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setHitlBusy(false);
    }
  }

  const sevClass =
    diagnosis?.severity === "SEV-1"
      ? "badge-sev1"
      : diagnosis?.severity === "SEV-2"
      ? "badge-sev2"
      : "badge-sev3";

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Activity size={24} color="#38bdf8" />
          <div>
            <h1>OpsTriage</h1>
            <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
              Agentic SRE Copilot • MCP Telemetry + Hybrid RRF (pgvector) + LangGraph HITL
            </div>
          </div>
        </div>
        <div className="row">
          <span className={`badge ${status === "AWAITING_APPROVAL" ? "badge-warn" : status === "COMPLETED" ? "badge-ok" : ""}`}>
            Status: {status}
          </span>
          {runId && <span className="badge">Run: {runId.slice(0, 8)}</span>}
        </div>
      </header>

      <div className="grid">
        {/* LEFT COLUMN: Incident Console & Telemetry */}
        <section className="stack">
          <div className="card stack">
            <div className="card-title">
              <span>Incident Alert Console</span>
              <Terminal size={15} />
            </div>

            <div>
              <div style={{ fontSize: "0.76rem", color: "var(--muted)", marginBottom: 6 }}>
                Retrieval Mode (Ablation Toggle)
              </div>
              <div className="mode-toggle">
                <button
                  type="button"
                  className={`mode-btn ${ragMode === "hybrid" ? "active" : ""}`}
                  onClick={() => setRagMode("hybrid")}
                  disabled={isRunning}
                >
                  Hybrid RRF (Vector + BM25)
                </button>
                <button
                  type="button"
                  className={`mode-btn ${ragMode === "vector_only" ? "active" : ""}`}
                  onClick={() => setRagMode("vector_only")}
                  disabled={isRunning}
                >
                  Vector-Only (Baseline)
                </button>
              </div>
            </div>

            <div>
              <div style={{ fontSize: "0.76rem", color: "var(--muted)", marginBottom: 6 }}>
                Alert Payload / Symptom
              </div>
              <textarea
                rows={4}
                value={alertText}
                onChange={(e) => setAlertText(e.target.value)}
                placeholder="Paste a production alert or symptom..."
                disabled={isRunning}
              />
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={startInvestigation}
              disabled={isRunning}
            >
              {isRunning ? (
                <>
                  <Loader2 size={16} className="spin" /> Investigating via MCP & RAG...
                </>
              ) : (
                <>
                  <Play size={16} /> Run Autonomous Triage
                </>
              )}
            </button>

            {errorMsg && (
              <div className="trace-item" style={{ borderLeftColor: "var(--red)", color: "#fca5a5" }}>
                <strong>Error:</strong> {errorMsg}
              </div>
            )}
          </div>

          <div className="card stack">
            <div className="card-title">
              <span>Preset Outage Scenarios</span>
              <AlertTriangle size={15} />
            </div>
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="preset-btn"
                disabled={isRunning}
                onClick={() => setAlertText(p.alert)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: "0.82rem" }}>{p.label}</strong>
                  <span className="badge">{p.tag}</span>
                </div>
                <small>{p.alert}</small>
              </button>
            ))}
          </div>

          <div className="card stack">
            <div className="card-title">
              <span>Run Cost & Latency</span>
              <Database size={15} />
            </div>
            <div className="kpi-grid">
              <div className="kpi">
                <label>Latency</label>
                <strong>{latencyMs ? `${(latencyMs / 1000).toFixed(1)}s` : "—"}</strong>
              </div>
              <div className="kpi">
                <label>Tokens</label>
                <strong>
                  {tokenUsage
                    ? `${tokenUsage.promptTokens + tokenUsage.completionTokens}`
                    : "—"}
                </strong>
              </div>
              <div className="kpi">
                <label>Est. Cost</label>
                <strong>{tokenUsage ? `$${tokenUsage.costUsd.toFixed(4)}` : "—"}</strong>
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: HITL Gate, RCA Report, Live Trace, Retrieved Chunks */}
        <section className="stack">
          {/* HITL APPROVAL GATE */}
          {pendingAction && (
            <div className="hitl-card stack">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div className="row">
                  <ShieldAlert size={20} color="#f59e0b" />
                  <strong style={{ fontSize: "0.98rem" }}>
                    Human-in-the-Loop Approval Gate (Paused at Postgres Checkpoint)
                  </strong>
                </div>
                <span className="badge badge-warn">{pendingAction.actionType}</span>
              </div>

              <p style={{ fontSize: "0.88rem" }}>
                <strong>Target:</strong> <code>{pendingAction.targetService}</code> —{" "}
                {pendingAction.summary}
              </p>

              <div className="stack" style={{ gap: 8 }}>
                {Object.entries(editableParams).map(([k, v]) => (
                  <div key={k} style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 8, alignItems: "center" }}>
                    <code style={{ fontSize: "0.8rem", color: "var(--muted)" }}>{k}</code>
                    <input
                      value={v}
                      onChange={(e) =>
                        setEditableParams((prev) => ({ ...prev, [k]: e.target.value }))
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="row">
                <button
                  type="button"
                  className="btn btn-approve"
                  disabled={hitlBusy}
                  onClick={() => handleHitlDecision("APPROVED")}
                >
                  {hitlBusy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={16} />}
                  Approve & Execute via MCP
                </button>
                <button
                  type="button"
                  className="btn btn-reject"
                  disabled={hitlBusy}
                  onClick={() => handleHitlDecision("REJECTED")}
                >
                  <XCircle size={16} /> Reject Action
                </button>
              </div>
            </div>
          )}

          {/* HITL EXECUTION RESULT */}
          {hitlResult && (
            <div className="card" style={{ borderColor: "rgba(34, 197, 94, 0.5)" }}>
              <div className="card-title" style={{ color: "#86efac" }}>
                <span className="row">
                  <CheckCircle2 size={16} /> MCP Remediation Result (Audited in Postgres)
                </span>
              </div>
              <pre className="code-block">{JSON.stringify(hitlResult, null, 2)}</pre>
            </div>
          )}

          {/* STRUCTURED RCA REPORT */}
          {diagnosis && (
            <div className="card stack">
              <div className="card-title">
                <span>Root Cause Analysis (Grounded Report)</span>
                <div className="row">
                  <span className={`badge ${diagnosis.status === "ABSTAINED" ? "badge-warn" : sevClass}`}>
                    {diagnosis.status === "ABSTAINED" ? "ABSTAINED" : diagnosis.severity}
                  </span>
                  <span className="badge">
                    Confidence: {Math.round(diagnosis.confidence * 100)}%
                  </span>
                </div>
              </div>

              <p style={{ fontSize: "0.92rem" }}>{diagnosis.rootCause}</p>

              {diagnosis.citations.length > 0 && (
                <div>
                  <div style={{ fontSize: "0.76rem", color: "var(--muted)", marginBottom: 6 }}>
                    Verified Runbook Citations (click to inspect source chunk):
                  </div>
                  <div className="row">
                    {diagnosis.citations.map((cite) => {
                      const match = cite.match(/RB-\d+/);
                      const docId = match ? match[0] : null;
                      return (
                        <button
                          key={cite}
                          type="button"
                          className={`cite-pill ${selectedDocId === docId ? "selected" : ""}`}
                          onClick={() => setSelectedDocId(docId === selectedDocId ? null : docId)}
                        >
                          {cite}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {diagnosis.evidenceTimeline.length > 0 && (
                <div>
                  <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--muted)", marginBottom: 6 }}>
                    Evidence Timeline
                  </div>
                  <ul style={{ paddingLeft: 18, fontSize: "0.86rem" }}>
                    {diagnosis.evidenceTimeline.map((item, idx) => (
                      <li key={idx} style={{ marginBottom: 4 }}>
                        <code>{item.source}</code>: {item.finding}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {diagnosis.mitigationSteps.length > 0 && (
                <div>
                  <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--muted)", marginBottom: 6 }}>
                    Mitigation Steps
                  </div>
                  <ol style={{ paddingLeft: 18, fontSize: "0.86rem" }}>
                    {diagnosis.mitigationSteps.map((step, idx) => (
                      <li key={idx} style={{ marginBottom: 4 }}>
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          )}

          {/* LIVE LANGGRAPH & MCP TRACE STREAM */}
          <div className="card stack">
            <div className="card-title">
              <span>Live Agent & MCP Telemetry Trace ({events.length} steps)</span>
              <span className="badge">{toolTraces.length} MCP Calls</span>
            </div>

            {events.length === 0 && !isRunning && (
              <div style={{ fontSize: "0.85rem", color: "var(--muted)" }}>
                Select a preset outage or paste an alert on the left, then click{" "}
                <strong>Run Autonomous Triage</strong> to watch live LangGraph + MCP execution.
              </div>
            )}

            {events.map((ev) => {
              const cls =
                ev.node === "mcp_tool_node"
                  ? "tool"
                  : ev.node === "retrieve_runbooks_node"
                  ? "rag"
                  : ev.node === "grade_evidence_node"
                  ? "grade"
                  : "";
              return (
                <div key={ev.id} className={`trace-item ${cls}`}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{ev.node}</strong>
                    <span className="badge">{(ev.elapsedMs / 1000).toFixed(1)}s</span>
                  </div>
                  <div style={{ marginTop: 4 }}>{ev.summary}</div>
                  {ev.payload != null && (
                    <details style={{ marginTop: 6 }}>
                      <summary style={{ cursor: "pointer", fontSize: "0.76rem", color: "var(--muted)" }}>
                        Inspect raw JSON payload
                      </summary>
                      <pre className="code-block">{JSON.stringify(ev.payload, null, 2)}</pre>
                    </details>
                  )}
                </div>
              );
            })}
          </div>

          {/* RETRIEVED HYBRID RAG CHUNKS */}
          {chunks.length > 0 && (
            <div className="card stack">
              <div className="card-title">
                <span className="row">
                  <BookOpen size={15} /> Retrieved Runbook Chunks ({ragMode.toUpperCase()})
                </span>
                {selectedDocId && (
                  <button
                    type="button"
                    className="cite-pill"
                    onClick={() => setSelectedDocId(null)}
                  >
                    Filter: {selectedDocId} ×
                  </button>
                )}
              </div>

              {chunks
                .filter((c) => !selectedDocId || c.docId === selectedDocId)
                .map((c, idx) => (
                  <div key={`${c.docId}-${c.sectionHeading}-${idx}`} className="trace-item rag">
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <strong>
                        [{c.docId} §{c.sectionHeading}] — {c.title}
                      </strong>
                      <span className="badge">
                        {c.serviceTag} • score={c.score.toFixed(4)}
                      </span>
                    </div>
                    <p style={{ fontSize: "0.82rem", color: "var(--muted)", marginTop: 6, whiteSpace: "pre-line" }}>
                      {c.content}
                    </p>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}