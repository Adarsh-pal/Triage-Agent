import crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { pool } from "../../../packages/rag/src/db.js";
import {
  DEPLOYMENTS_FIXTURES,
  METRICS_FIXTURES,
  POD_LOGS_FIXTURES,
  type MetricName,
  type ServiceName,
} from "./fixtures.js";

const SERVICE_ENUM = z.enum([
  "api-gateway",
  "checkout-service",
  "orders-api",
  "billing-worker",
  "webhook-worker",
  "redis",
  "mysql",
  "auth-service",
]);

const METRIC_ENUM = z.enum([
  "p99_latency_ms",
  "error_rate_5xx",
  "cpu_utilization",
  "memory_usage_pct",
  "queue_depth",
  "db_active_conns",
]);

export function createTelemetryMcpServer(): McpServer {
  const server = new McpServer({
    name: "opstriage-telemetry-mcp",
    version: "1.0.0",
  });

  // 1. Read-Only: Query Prometheus Metrics
  server.registerTool(
    "query_prometheus_metrics",
    {
      title: "Query Prometheus Metrics",
      description:
        "Read-only tool to fetch Prometheus time-series metrics (baseline, peak, latest, anomaly flag) for a production service.",
      inputSchema: {
        service: SERVICE_ENUM.describe("Target service name"),
        metric: METRIC_ENUM.describe("Prometheus metric to query"),
        windowMinutes: z
          .number()
          .int()
          .min(5)
          .max(120)
          .default(30)
          .describe("Lookback window in minutes (5-120)"),
      },
    },
    async ({ service, metric, windowMinutes }) => {
      const series = METRICS_FIXTURES[service as ServiceName]?.[metric as MetricName];

      const payload = series
        ? { service, metric, windowMinutes, found: true, ...series }
        : {
            service,
            metric,
            windowMinutes,
            found: false,
            anomalyDetected: false,
            note: `No anomalous ${metric} series recorded for ${service} in the last ${windowMinutes}m.`,
          };

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    }
  );

  // 2. Read-Only: Fetch Kubernetes Pod Logs
  server.registerTool(
    "fetch_pod_logs",
    {
      title: "Fetch Kubernetes Pod Logs",
      description:
        "Read-only tool to retrieve recent ERROR, WARN, or FATAL log entries from Kubernetes pods for a service.",
      inputSchema: {
        service: SERVICE_ENUM.describe("Target service name"),
        severity: z.enum(["ALL", "ERROR", "WARN", "FATAL"]).default("ALL"),
        limit: z.number().int().min(1).max(25).default(10),
        grepPattern: z.string().optional().describe("Optional case-insensitive substring filter"),
      },
    },
    async ({ service, severity, limit, grepPattern }) => {
      let logs = POD_LOGS_FIXTURES[service as ServiceName] ?? [];

      if (severity !== "ALL") {
        logs = logs.filter((l) => l.level === severity);
      }
      if (grepPattern) {
        const needle = grepPattern.toLowerCase();
        logs = logs.filter(
          (l) =>
            l.message.toLowerCase().includes(needle) ||
            l.errorCode.toLowerCase().includes(needle)
        );
      }

      const payload = {
        service,
        totalMatched: logs.length,
        logs: logs.slice(0, limit),
      };

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    }
  );

  // 3. Read-Only: Get Recent Deployments
  server.registerTool(
    "get_recent_deployments",
    {
      title: "Get Recent Deployments",
      description:
        "Read-only tool to inspect recent production releases, commit SHAs, authors, and changed files for a service.",
      inputSchema: {
        service: SERVICE_ENUM.describe("Target service name"),
        hoursBack: z.number().int().min(1).max(72).default(24),
      },
    },
    async ({ service, hoursBack }) => {
      const deployments = DEPLOYMENTS_FIXTURES[service as ServiceName] ?? [];
      const payload = {
        service,
        hoursBack,
        count: deployments.length,
        deployments,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    }
  );

  // 4. HITL-Gated Write Tool: Execute Remediation Action
  server.registerTool(
    "execute_remediation_action",
    {
      title: "Execute Approved Remediation Action (HITL-Gated)",
      description:
        "Executes a remediation action (rollback PR, deployment scale, or Jira incident) ONLY after explicit human approval is persisted in PostgreSQL.",
      inputSchema: {
        runId: z.string().uuid().describe("Triage run UUID from triage_runs"),
        actionType: z.enum(["CREATE_ROLLBACK_PR", "SCALE_DEPLOYMENT", "CREATE_JIRA_INCIDENT"]),
        targetService: SERVICE_ENUM,
        parameters: z.record(z.string(), z.string()),
      },
    },
    async ({ runId, actionType, targetService, parameters }) => {
      const { rows } = await pool.query(
        `SELECT status, approval_decision FROM triage_runs WHERE id = $1`,
        [runId]
      );

      if (rows.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "REJECTED",
                reason: `Unknown triage runId: ${runId}`,
              }),
            },
          ],
        };
      }

      if (rows[0].approval_decision !== "APPROVED") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "BLOCKED_BY_HITL_POLICY",
                reason: `Write action ${actionType} denied: human approval_decision is '${rows[0].approval_decision ?? "PENDING"}', expected 'APPROVED'.`,
              }),
            },
          ],
        };
      }

      const ticketId = `OPS-${crypto.randomInt(1000, 9999)}`;
      const result = {
        status: "EXECUTED",
        actionType,
        targetService,
        parameters,
        referenceUrl:
          actionType === "CREATE_ROLLBACK_PR"
            ? `https://github.com/org/${targetService}/pull/${crypto.randomInt(400, 999)}`
            : `https://jira.internal/browse/${ticketId}`,
        executedAt: new Date().toISOString(),
      };

      await pool.query(
        `INSERT INTO audit_logs (run_id, event_type, payload, duration_ms) VALUES ($1, $2, $3::jsonb, $4)`,
        [runId, "HITL_ACTION_EXECUTED", JSON.stringify(result), 12]
      );

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    }
  );

  return server;
}