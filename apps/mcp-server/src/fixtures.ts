export type ServiceName =
  | "api-gateway"
  | "checkout-service"
  | "orders-api"
  | "billing-worker"
  | "webhook-worker"
  | "redis"
  | "mysql"
  | "auth-service";

export type MetricName =
  | "p99_latency_ms"
  | "error_rate_5xx"
  | "cpu_utilization"
  | "memory_usage_pct"
  | "queue_depth"
  | "db_active_conns";

export interface MetricSeries {
  baseline: number;
  peak: number;
  latest: number;
  unit: string;
  anomalyDetected: boolean;
  points: Array<{ ts: string; value: number }>;
}

export interface PodLogEntry {
  ts: string;
  pod: string;
  level: "ERROR" | "WARN" | "FATAL";
  errorCode: string;
  message: string;
}

export interface DeploymentEntry {
  releaseId: string;
  commitSha: string;
  author: string;
  summary: string;
  deployedAt: string;
  changedFiles: string[];
}

export const METRICS_FIXTURES: Record<ServiceName, Partial<Record<MetricName, MetricSeries>>> = {
  redis: {
    memory_usage_pct: {
      baseline: 61.5,
      peak: 98.7,
      latest: 98.4,
      unit: "%",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 62.1 },
        { ts: "2026-12-24T08:05:00Z", value: 78.4 },
        { ts: "2026-12-24T08:10:00Z", value: 94.9 },
        { ts: "2026-12-24T08:15:00Z", value: 98.7 },
        { ts: "2026-12-24T08:20:00Z", value: 98.4 },
      ],
    },
    cpu_utilization: {
      baseline: 18,
      peak: 34,
      latest: 31,
      unit: "%",
      anomalyDetected: false,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 19 },
        { ts: "2026-12-24T08:10:00Z", value: 34 },
        { ts: "2026-12-24T08:20:00Z", value: 31 },
      ],
    },
    db_active_conns: {
      baseline: 420,
      peak: 510,
      latest: 495,
      unit: "connections",
      anomalyDetected: false,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 425 },
        { ts: "2026-12-24T08:10:00Z", value: 510 },
        { ts: "2026-12-24T08:20:00Z", value: 495 },
      ],
    },
  },

  "checkout-service": {
    error_rate_5xx: {
      baseline: 0.2,
      peak: 18.6,
      latest: 17.9,
      unit: "%",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 0.2 },
        { ts: "2026-12-24T08:10:00Z", value: 11.4 },
        { ts: "2026-12-24T08:15:00Z", value: 18.6 },
        { ts: "2026-12-24T08:20:00Z", value: 17.9 },
      ],
    },
    p99_latency_ms: {
      baseline: 180,
      peak: 2450,
      latest: 2310,
      unit: "ms",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 185 },
        { ts: "2026-12-24T08:10:00Z", value: 1620 },
        { ts: "2026-12-24T08:20:00Z", value: 2310 },
      ],
    },
    memory_usage_pct: {
      baseline: 44,
      peak: 51,
      latest: 49,
      unit: "%",
      anomalyDetected: false,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 44 },
        { ts: "2026-12-24T08:20:00Z", value: 49 },
      ],
    },
  },

  mysql: {
    db_active_conns: {
      baseline: 48,
      peak: 192,
      latest: 188,
      unit: "connections (max 200)",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 50 },
        { ts: "2026-12-24T08:10:00Z", value: 145 },
        { ts: "2026-12-24T08:15:00Z", value: 192 },
        { ts: "2026-12-24T08:20:00Z", value: 188 },
      ],
    },
    p99_latency_ms: {
      baseline: 42,
      peak: 5120,
      latest: 4890,
      unit: "ms",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 45 },
        { ts: "2026-12-24T08:10:00Z", value: 2980 },
        { ts: "2026-12-24T08:15:00Z", value: 5120 },
        { ts: "2026-12-24T08:20:00Z", value: 4890 },
      ],
    },
  },

  "orders-api": {
    p99_latency_ms: {
      baseline: 210,
      peak: 5400,
      latest: 5210,
      unit: "ms",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 215 },
        { ts: "2026-12-24T08:10:00Z", value: 3600 },
        { ts: "2026-12-24T08:20:00Z", value: 5210 },
      ],
    },
    error_rate_5xx: {
      baseline: 0.1,
      peak: 14.3,
      latest: 13.8,
      unit: "%",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 0.1 },
        { ts: "2026-12-24T08:15:00Z", value: 14.3 },
        { ts: "2026-12-24T08:20:00Z", value: 13.8 },
      ],
    },
  },

  "billing-worker": {
    memory_usage_pct: {
      baseline: 52,
      peak: 99.6,
      latest: 96.2,
      unit: "% (limit 1Gi)",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 54 },
        { ts: "2026-12-24T08:08:00Z", value: 89 },
        { ts: "2026-12-24T08:12:00Z", value: 99.6 },
        { ts: "2026-12-24T08:13:00Z", value: 31 },
        { ts: "2026-12-24T08:20:00Z", value: 96.2 },
      ],
    },
    error_rate_5xx: {
      baseline: 0.1,
      peak: 22.5,
      latest: 19.4,
      unit: "%",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 0.1 },
        { ts: "2026-12-24T08:13:00Z", value: 22.5 },
        { ts: "2026-12-24T08:20:00Z", value: 19.4 },
      ],
    },
  },

  "api-gateway": {
    p99_latency_ms: {
      baseline: 260,
      peak: 4820,
      latest: 4590,
      unit: "ms",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 270 },
        { ts: "2026-12-24T08:10:00Z", value: 3100 },
        { ts: "2026-12-24T08:15:00Z", value: 4820 },
        { ts: "2026-12-24T08:20:00Z", value: 4590 },
      ],
    },
    error_rate_5xx: {
      baseline: 0.3,
      peak: 9.8,
      latest: 9.1,
      unit: "%",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 0.3 },
        { ts: "2026-12-24T08:15:00Z", value: 9.8 },
        { ts: "2026-12-24T08:20:00Z", value: 9.1 },
      ],
    },
  },

  "webhook-worker": {
    queue_depth: {
      baseline: 120,
      peak: 18450,
      latest: 18210,
      unit: "jobs (waiting + failed)",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 140 },
        { ts: "2026-12-24T08:10:00Z", value: 7800 },
        { ts: "2026-12-24T08:15:00Z", value: 14300 },
        { ts: "2026-12-24T08:20:00Z", value: 18210 },
      ],
    },
    cpu_utilization: {
      baseline: 28,
      peak: 98.4,
      latest: 97.1,
      unit: "%",
      anomalyDetected: true,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 30 },
        { ts: "2026-12-24T08:10:00Z", value: 94.2 },
        { ts: "2026-12-24T08:20:00Z", value: 97.1 },
      ],
    },
  },

  "auth-service": {
    p99_latency_ms: {
      baseline: 55,
      peak: 68,
      latest: 59,
      unit: "ms",
      anomalyDetected: false,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 56 },
        { ts: "2026-12-24T08:20:00Z", value: 59 },
      ],
    },
    error_rate_5xx: {
      baseline: 0.05,
      peak: 0.08,
      latest: 0.05,
      unit: "%",
      anomalyDetected: false,
      points: [
        { ts: "2026-12-24T08:00:00Z", value: 0.05 },
        { ts: "2026-12-24T08:20:00Z", value: 0.05 },
      ],
    },
  },
};

export const POD_LOGS_FIXTURES: Record<ServiceName, PodLogEntry[]> = {
  "checkout-service": [
    {
      ts: "2026-12-24T08:14:11Z",
      pod: "checkout-service-6c9f7b-x8k2m",
      level: "ERROR",
      errorCode: "REDIS_OOM",
      message: "ReplyError: OOM command not allowed when used memory > 'maxmemory' while writing session:usr_94812",
    },
    {
      ts: "2026-12-24T08:15:02Z",
      pod: "checkout-service-6c9f7b-p4n9q",
      level: "ERROR",
      errorCode: "REDIS_OOM",
      message: "ReplyError: OOM command not allowed when used memory > 'maxmemory' (maxmemory-policy=noeviction)",
    },
    {
      ts: "2026-12-24T08:16:19Z",
      pod: "checkout-service-6c9f7b-x8k2m",
      level: "WARN",
      errorCode: "CACHE_FALLBACK",
      message: "Session cache write failed; falling back to primary DB with elevated latency (2310ms)",
    },
  ],

  redis: [
    {
      ts: "2026-12-24T08:13:58Z",
      pod: "redis-primary-0",
      level: "ERROR",
      errorCode: "OOM_MAXMEMORY",
      message: "OOM command not allowed when used memory > 'maxmemory' (used_memory=4228910208, maxmemory=4294967296, policy=noeviction)",
    },
    {
      ts: "2026-12-24T08:15:44Z",
      pod: "redis-primary-0",
      level: "WARN",
      errorCode: "TTL_MISSING",
      message: "Keyspace audit: 1.84M keys matching prefix session:* have ttl=-1 (persistent)",
    },
  ],

  "orders-api": [
    {
      ts: "2026-12-24T08:14:22Z",
      pod: "orders-api-7d8c5f-j2r8v",
      level: "ERROR",
      errorCode: "ER_LOCK_WAIT_TIMEOUT",
      message: "MySQL Error 1205 (ER_LOCK_WAIT_TIMEOUT): Lock wait timeout exceeded; try restarting transaction on table orders",
    },
    {
      ts: "2026-12-24T08:15:30Z",
      pod: "orders-api-7d8c5f-m9t1w",
      level: "ERROR",
      errorCode: "ER_LOCK_WAIT_TIMEOUT",
      message: "POST /v1/orders failed with HTTP 504 after waiting 50s for InnoDB gap lock on orders(tenant_id, status)",
    },
  ],

  mysql: [
    {
      ts: "2026-12-24T08:14:19Z",
      pod: "mysql-primary-0",
      level: "ERROR",
      errorCode: "ER_LOCK_WAIT_TIMEOUT",
      message: "InnoDB lock wait exceeded 50s: blocking trx_id=884912 running unindexed UPDATE orders SET reconciled=1 WHERE created_at < '2026-12-20'",
    },
    {
      ts: "2026-12-24T08:15:50Z",
      pod: "mysql-primary-0",
      level: "WARN",
      errorCode: "POOL_HIGH_WATERMARK",
      message: "Active connections reached 192/200 due to queued write transactions waiting on gap locks",
    },
  ],

  "billing-worker": [
    {
      ts: "2026-12-24T08:12:04Z",
      pod: "billing-worker-5f6a8d-k7v3n",
      level: "FATAL",
      errorCode: "OOM_KILLED_137",
      message: "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory during generateMonthlyInvoiceCsv()",
    },
    {
      ts: "2026-12-24T08:12:06Z",
      pod: "billing-worker-5f6a8d-k7v3n",
      level: "ERROR",
      errorCode: "EXIT_CODE_137",
      message: "Kubernetes container terminated: Last State Reason=OOMKilled, Exit Code=137 (limit 1Gi)",
    },
  ],

  "api-gateway": [
    {
      ts: "2026-12-24T08:14:40Z",
      pod: "api-gateway-9b2e4c-q1z6x",
      level: "ERROR",
      errorCode: "ETIMEDOUT",
      message: "504 Gateway Timeout: upstream request timeout after 4500ms calling http://orders-api:8080/v1/orders",
    },
    {
      ts: "2026-12-24T08:15:12Z",
      pod: "api-gateway-9b2e4c-r5y8d",
      level: "WARN",
      errorCode: "TAIL_LATENCY_FANOUT",
      message: "Dashboard aggregate endpoint /v1/overview waited 4810ms on slow upstream orders-api while auth-service returned in 42ms",
    },
  ],

  "webhook-worker": [
    {
      ts: "2026-12-24T08:13:15Z",
      pod: "webhook-worker-4a7c9e-b3m2k",
      level: "ERROR",
      errorCode: "BULLMQ_JOB_STALLED",
      message: "BullMQ WorkerError: jobId=wh_99214 stalled more than allowable limit (Missing lock for job after 30000ms lockDuration)",
    },
    {
      ts: "2026-12-24T08:14:55Z",
      pod: "webhook-worker-4a7c9e-n8p4v",
      level: "WARN",
      errorCode: "EVENT_LOOP_LAG",
      message: "Node.js event loop blocked for 34200ms during synchronous HMAC/PDF payload signing; BullMQ lock renewal failed",
    },
  ],

  "auth-service": [],
};

export const DEPLOYMENTS_FIXTURES: Record<ServiceName, DeploymentEntry[]> = {
  "checkout-service": [
    {
      releaseId: "v2.14.3",
      commitSha: "8f3a1c9",
      author: "dev-rahul",
      summary: "Refactor sessionCache.ts to cache full cart snapshots in Redis (accidentally removed EX 3600 TTL arg)",
      deployedAt: "2026-12-24T07:55:00Z",
      changedFiles: ["src/cache/sessionCache.ts", "src/checkout/checkout.service.ts"],
    },
  ],
  "orders-api": [
    {
      releaseId: "v4.8.1",
      commitSha: "c19e4b2",
      author: "dev-priya",
      summary: "Add nightly reconciliation cron updating orders.reconciled without composite index on (created_at, reconciled)",
      deployedAt: "2026-12-24T07:45:00Z",
      changedFiles: ["src/jobs/reconcileOrders.ts", "migrations/20261224_add_reconciled_col.sql"],
    },
  ],
  "billing-worker": [
    {
      releaseId: "v1.19.0",
      commitSha: "e72d5a4",
      author: "dev-amit",
      summary: "Switch monthly invoice export to load all tenant rows into memory before CSV serialization",
      deployedAt: "2026-12-24T07:30:00Z",
      changedFiles: ["src/exports/invoiceCsv.ts"],
    },
  ],
  "webhook-worker": [
    {
      releaseId: "v3.4.2",
      commitSha: "a45b9f0",
      author: "dev-neha",
      summary: "Add synchronous SHA-512 payload signing and zlib compression inside BullMQ processor loop",
      deployedAt: "2026-12-24T07:50:00Z",
      changedFiles: ["src/workers/webhook.processor.ts"],
    },
  ],
  "api-gateway": [
    {
      releaseId: "v5.2.0",
      commitSha: "7d1a0e3",
      author: "dev-adarsh",
      summary: "Add /v1/overview parallel fan-out endpoint aggregating orders-api and auth-service",
      deployedAt: "2026-12-23T14:10:00Z",
      changedFiles: ["src/gateway/overview.controller.ts"],
    },
  ],
  redis: [],
  mysql: [],
  "auth-service": [],
};