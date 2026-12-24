import { z } from "zod";
import type { SearchMode } from "../../rag/src/search.js";

export const VALID_SERVICES = [
  "api-gateway",
  "checkout-service",
  "orders-api",
  "billing-worker",
  "webhook-worker",
  "redis",
  "mysql",
  "auth-service",
] as const;

export const VALID_METRICS = [
  "p99_latency_ms",
  "error_rate_5xx",
  "cpu_utilization",
  "memory_usage_pct",
  "queue_depth",
  "db_active_conns",
] as const;

export const ToolCallRequestSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("query_prometheus_metrics"),
    args: z.object({
      service: z.enum(VALID_SERVICES),
      metric: z.enum(VALID_METRICS),
      windowMinutes: z.number().int().min(5).max(120).default(30),
    }),
  }),
  z.object({
    tool: z.literal("fetch_pod_logs"),
    args: z.object({
      service: z.enum(VALID_SERVICES),
      severity: z.enum(["ALL", "ERROR", "WARN", "FATAL"]).default("ALL"),
      limit: z.number().int().min(1).max(25).default(10),
      grepPattern: z.string().optional(),
    }),
  }),
  z.object({
    tool: z.literal("get_recent_deployments"),
    args: z.object({
      service: z.enum(VALID_SERVICES),
      hoursBack: z.number().int().min(1).max(72).default(24),
    }),
  }),
]);

export const PlanOutputSchema = z.object({
  hypothesis: z.string(),
  suspectedServices: z.array(z.enum(VALID_SERVICES)).default([]),
  toolCalls: z.array(ToolCallRequestSchema).max(3).default([]),
  ragQueryHint: z.string(),
});

export const EvidenceGradeSchema = z.object({
  grade: z.enum(["SUFFICIENT", "NEEDS_MORE_DATA", "INSUFFICIENT_ABSTAIN"]),
  reasoning: z.string(),
  missingSignals: z.array(z.string()).default([]),
  nextTargetService: z.enum(VALID_SERVICES).nullable().default(null),
});

export const ProposedActionSchema = z.object({
  actionType: z.enum(["CREATE_ROLLBACK_PR", "SCALE_DEPLOYMENT", "CREATE_JIRA_INCIDENT"]),
  targetService: z.enum(VALID_SERVICES),
  summary: z.string(),
  parameters: z.record(z.string(), z.string()),
  requiresHumanApproval: z.literal(true),
});

export const TriageReportSchema = z.object({
  status: z.enum(["COMPLETED", "ABSTAINED"]),
  severity: z.enum(["SEV-1", "SEV-2", "SEV-3", "UNKNOWN"]),
  confidence: z.number().min(0).max(1),
  rootCause: z.string(),
  evidenceTimeline: z.array(
    z.object({
      source: z.string(),
      finding: z.string(),
    })
  ),
  mitigationSteps: z.array(z.string()),
  citations: z.array(z.string()),
  missingSignals: z.array(z.string()).default([]),
  proposedAction: ProposedActionSchema.nullable().default(null),
});

export type ToolCallRequest = z.infer<typeof ToolCallRequestSchema>;
export type PlanOutput = z.infer<typeof PlanOutputSchema>;
export type EvidenceGrade = z.infer<typeof EvidenceGradeSchema>;
export type ProposedAction = z.infer<typeof ProposedActionSchema>;
export type TriageReport = z.infer<typeof TriageReportSchema>;

export interface ToolTraceEntry {
  iteration: number;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  latencyMs: number;
}

export interface RetrievedChunkEntry {
  docId: string;
  title: string;
  sectionHeading: string;
  serviceTag: string;
  content: string;
  score: number;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

export interface HitlResumePayload {
  decision: "APPROVED" | "REJECTED";
  editedParameters?: Record<string, string>;
}

export interface TriageInput {
  alertText: string;
  ragMode?: SearchMode;
  enableHitl?: boolean;
  runId?: string;
}

// Per-1M token USD pricing
const MODEL_PRICING_PER_1M: Record<string, { input: number; output: number }> = {
  "gemini-helium": { input: 1.5, output: 7.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
};

export function calculateCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const rates = MODEL_PRICING_PER_1M[model] ?? { input: 1.5, output: 7.5 };
  return (promptTokens * rates.input + completionTokens * rates.output) / 1_000_000;
}