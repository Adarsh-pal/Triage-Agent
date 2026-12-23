import fs from "node:fs/promises";
import path from "node:path";

const RUNBOOKS: Record<string, string> = {
  "RB-02-redis-connection-saturation.md": `---
doc_id: RB-02
title: Redis Connection Pool Saturation & Client Refusals
service_tag: redis
---

## Symptoms
Backend NestJS microservices throw \`ERR max number of clients reached\` or \`ECONNRESET\` when attempting to acquire Redis connections. Health checks flap across multiple pods simultaneously.

## Telemetry Signals
- Prometheus \`db_active_conns\` on \`redis\` approaches \`maxclients\` (default 10000) or pod-level pool ceiling.
- Pod logs contain \`ERR max number of clients reached\` or \`Connection is closed\`.
- Recent deployments may have created per-request \`ioredis\` clients instead of reusing a singleton connection pool, or opened leaked Pub/Sub subscribers.

## Immediate Mitigation
1. Run \`CLIENT LIST\` on Redis to identify which service IP or client name holds idle or leaked connections.
2. Disconnect idle leaked clients via \`CLIENT KILL TYPE normal IDLE 300\` and temporarily raise \`maxclients\` if host file descriptors allow.
3. Restart offending worker pods to clear leaked Pub/Sub sockets.

## Permanent Fix
1. Enforce singleton Redis connection pooling in NestJS dependency injection modules and forbid instantiating \`new Redis()\` inside request handlers.
2. Configure \`timeout 300\` and \`tcp-keepalive 60\` on the Redis server to reap dead sockets automatically.
3. Alert when Redis connected clients exceed 75% of \`maxclients\`.
`,

  "RB-03-redis-hot-key-latency.md": `---
doc_id: RB-03
title: Redis Hot Key & Single-Threaded CPU Saturation
service_tag: redis
---

## Symptoms
All services sharing the Redis cluster experience sudden p99 latency spikes (>500ms) and command timeouts, even though total memory usage and network bandwidth look normal.

## Telemetry Signals
- Prometheus \`cpu_utilization\` on \`redis\` hits 95–100% on a single core while \`p99_latency_ms\` climbs above 400ms.
- Pod logs show \`Command timed out\` or \`SLOWLOG\` entries dominated by \`KEYS *\`, \`SMEMBERS\`, or \`HGETALL\` on massive collections.
- A single tenant or global configuration key receives disproportionate read RPS (hot key).

## Immediate Mitigation
1. Inspect live expensive commands with \`SLOWLOG GET 20\` and run \`redis-cli --hotkeys\` (when using LFU) or \`MONITOR\` briefly for 2 seconds.
2. Disable or rate-limit any administrative endpoint issuing \`O(N)\` commands (\`KEYS *\`, unbounded \`LRANGE 0 -1\`).
3. Enable short-lived in-process L1 caching (5–15s TTL) on API pods for read-heavy global keys.

## Permanent Fix
1. Replace \`KEYS *\` with incremental \`SCAN\` and replace full-collection fetches with paginated \`HSCAN\` / \`ZRANGEBYSCORE\`.
2. Shard hot keys across randomized key suffixes (e.g., \`config:global:{0..9}\`) or serve read traffic via Redis read replicas.
3. Add CI lint rules blocking \`KEYS\` commands in application code.
`,

  "RB-04-k8s-oomkilled.md": `---
doc_id: RB-04
title: Kubernetes Container OOMKilled (Exit Code 137)
service_tag: kubernetes
---

## Symptoms
Application pods restart repeatedly with status \`OOMKilled\` and termination \`Exit Code 137\`. In-flight HTTP requests drop abruptly with 502 Bad Gateway responses during traffic spikes or large payload exports.

## Telemetry Signals
- Prometheus \`memory_usage_pct\` climbs linearly toward 100% of container memory limit, then drops sharply on pod restart.
- Pod logs contain \`FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\` or Kubernetes events report \`Reason: OOMKilled (Exit Code 137)\`.
- Recent deployments may have introduced unbounded in-memory caching, buffered large CSV/JSON exports in RAM, or omitted \`--max-old-space-size\`.

## Immediate Mitigation
1. Confirm termination reason via \`kubectl describe pod <pod-name>\` looking for \`Last State: Terminated, Reason: OOMKilled, Exit Code: 137\`.
2. Temporarily increase container \`resources.limits.memory\` by 50% and scale replica count to absorb traffic.
3. If triggered immediately after a release, roll back the deployment via \`kubectl rollout undo deployment/<service>\`.

## Permanent Fix
1. Stream large file exports and database cursors instead of buffering full result sets in Node.js heap memory.
2. Align Node.js \`NODE_OPTIONS=--max-old-space-size\` to 75% of the Kubernetes container memory limit so V8 triggers GC before the Linux OOM killer fires.
3. Capture heap snapshots under load tests and add memory-leak regression checks in staging.
`,

  "RB-05-k8s-crashloopbackoff.md": `---
doc_id: RB-05
title: Kubernetes CrashLoopBackOff on Startup Config or Secret Error
service_tag: kubernetes
---

## Symptoms
Newly rolled-out pods fail to reach Ready state and cycle through \`Error\` and \`CrashLoopBackOff\`. Deployment rollouts stall while older replicas remain overloaded or unavailable.

## Telemetry Signals
- Prometheus \`error_rate_5xx\` spikes if bad pods replace healthy ones, or available replica count drops below desired count.
- Pod logs (\`kubectl logs --previous\`) contain \`Missing required environment variable\`, \`EACCES: permission denied\`, or \`SyntaxError\` during bootstrap.
- Recent deployments modified \`ConfigMap\`, Kubernetes \`Secret\` keys, or Zod environment validation schemas.

## Immediate Mitigation
1. Inspect previous container crash output via \`kubectl logs <pod> --previous\`.
2. Immediately roll back the broken deployment revision with \`kubectl rollout undo deployment/<service>\`.
3. Verify referenced \`ConfigMap\` and \`Secret\` keys exist in the target namespace using \`kubectl describe pod <pod>\`.

## Permanent Fix
1. Enforce \`maxUnavailable: 0\` and \`maxSurge: 1\` in Kubernetes \`RollingUpdate\` strategy so failing new pods never terminate healthy replicas.
2. Validate environment schemas and secret presence in CI/ArgoCD pre-sync hooks before production promotion.
3. Version ConfigMaps immutably so rollbacks automatically restore matching configuration.
`,

  "RB-06-k8s-readiness-probe-failure.md": `---
doc_id: RB-06
title: Kubernetes Readiness Probe Failures & 503 Endpoint Drain
service_tag: kubernetes
---

## Symptoms
Ingress and API Gateway return \`503 Service Unavailable (no healthy upstream)\` even though pods are running and not restarting. Service endpoints list shrinks to zero.

## Telemetry Signals
- Prometheus \`error_rate_5xx\` jumps to >20% while \`cpu_utilization\` spikes above 90% due to event-loop blocking or downstream slowness.
- Kubernetes events show \`Readiness probe failed: HTTP probe failed with statuscode: 500\` or \`context deadline exceeded\`.
- The \`/health/ready\` endpoint often performs a deep synchronous check against a degraded downstream dependency (MySQL/Redis), causing cascading endpoint eviction.

## Immediate Mitigation
1. Check endpoint membership via \`kubectl get endpoints <service>\` and inspect probe events via \`kubectl describe pod <pod>\`.
2. Temporarily relax \`timeoutSeconds\` and \`failureThreshold\` on the readiness probe if pods are healthy but under transient CPU load.
3. Scale deployment replicas horizontally to relieve event-loop saturation.

## Permanent Fix
1. Separate \`/health/live\` (process responsiveness only) from \`/health/ready\` and never fail liveness/readiness probes on transient third-party outages.
2. Move CPU-intensive synchronous work (crypto, JSON parsing of multi-MB payloads) off the Node.js main thread into worker threads.
3. Configure PodDisruptionBudgets (PDB) and HorizontalPodAutoscaler (HPA) scaling at 65% CPU utilization.
`,

  "RB-08-mysql-connection-pool-exhaustion.md": `---
doc_id: RB-08
title: MySQL Connection Pool Exhaustion (ER_CON_COUNT_ERROR)
service_tag: mysql
---

## Symptoms
Microservices fail database queries with \`ER_CON_COUNT_ERROR: Too many connections\` or ORM pool timeouts (\`Timeout acquiring a connection from pool\`), causing widespread HTTP 500/503 errors.

## Telemetry Signals
- Prometheus \`db_active_conns\` hits 100% of \`max_connections\` and \`p99_latency_ms\` spikes above 5000ms.
- Pod logs contain \`ER_CON_COUNT_ERROR: Too many connections\` or \`Pool is full\`.
- Recent HPA autoscaling events multiplied pod replicas without scaling down per-pod pool size (\`replicas * pool_max > db max_connections\`), or transactions leaked connections without calling \`release()\`.

## Immediate Mitigation
1. Run \`SHOW PROCESSLIST\` to identify sleeping/idle connections or long-running unindexed queries.
2. Cap replica count temporarily or reduce per-pod connection pool \`max\` setting and trigger a rolling restart.
3. Kill idle leaked sessions older than 120 seconds using an admin superuser connection.

## Permanent Fix
1. Calculate per-pod pool budgets strictly using \`(max_connections * 0.8) / max_hpa_replicas\` or introduce a connection proxy (ProxySQL / RDS Proxy).
2. Wrap all manual transaction checkouts in \`try / finally { conn.release(); }\` blocks and enforce \`acquireTimeout\` and \`idleTimeout\`.
3. Add Prometheus alerts when \`db_active_conns\` exceeds 75% of \`max_connections\`.
`,

  "RB-09-mysql-replication-lag.md": `---
doc_id: RB-09
title: MySQL Read Replica Lag & Stale Read Anomalies
service_tag: mysql
---

## Symptoms
Users report missing updates immediately after writes (read-your-own-writes violations), such as newly provisioned cloud instances or orders not appearing on dashboard reloads.

## Telemetry Signals
- Prometheus \`p99_latency_ms\` remains normal on writes, while read-replica lag metric \`Seconds_Behind_Master\` climbs from <1s to >30s.
- Pod logs show \`EntityNotFoundException\` immediately following successful \`201 Created\` write logs for the same entity ID.
- Large single-transaction \`UPDATE\`/\`DELETE\` batch migrations on the primary delay single-threaded or binlog apply on replicas.

## Immediate Mitigation
1. Inspect replica status via \`SHOW REPLICA STATUS\\G\` and verify \`Seconds_Behind_Source\` and \`Replica_SQL_Running_State\`.
2. Route latency-critical read-after-write endpoints temporarily to the primary writer database via feature flag.
3. Pause non-urgent bulk backfill or cleanup scripts writing heavy binlog volume to the primary.

## Permanent Fix
1. Route read-after-write flows (user profile updates, newly created resource status) to the primary DB or short-lived Redis write-through cache.
2. Chunk bulk migrations into small batches (1,000–5,000 rows per transaction) with 100ms sleeps to avoid binlog spikes.
3. Enable MySQL multi-threaded parallel replication (\`replica_parallel_workers\`) and alert when lag exceeds 5 seconds.
`,

  "RB-10-apigw-upstream-504-timeout.md": `---
doc_id: RB-10
title: API Gateway Upstream 504 Gateway Timeout & Tail Latency Amplification
service_tag: api-gateway
---

## Symptoms
Clients receive \`504 Gateway Timeout\` on aggregate dashboard or checkout endpoints. Average latency may appear acceptable, while p99 tail latency explodes above gateway timeout thresholds (e.g., 5s–10s).

## Telemetry Signals
- Prometheus \`p99_latency_ms\` on \`api-gateway\` exceeds 4000ms and \`error_rate_5xx\` spikes above 5%.
- Pod logs show \`ETIMEDOUT\`, \`upstream request timeout\`, or \`504 Gateway Timeout\` targeting one specific downstream provider or microservice.
- Fan-out endpoints making parallel calls to multiple services suffer tail latency amplification when a single downstream service degrades.

## Immediate Mitigation
1. Identify the slow downstream service from gateway access logs (\`upstream_response_time\`) and check its Prometheus latency/DB metrics.
2. Lower per-upstream request timeout (e.g., to 2000ms) and return graceful partial/cached responses for non-critical dashboard widgets.
3. Disable aggressive synchronous retries at the gateway to prevent retry storms from worsening downstream overload.

## Permanent Fix
1. Enforce strict timeout budgets across all gateway fan-out calls, paired with bounded exponential backoff + full jitter only on idempotent requests.
2. Isolate slow third-party provider integrations behind asynchronous BullMQ workflows rather than blocking synchronous HTTP requests.
3. Track per-upstream p95/p99 SLOs independently in Prometheus/Grafana.
`,

  "RB-11-apigw-circuit-breaker-open.md": `---
doc_id: RB-11
title: API Gateway Circuit Breaker Open & 502 Bad Gateway Storm
service_tag: api-gateway
---

## Symptoms
API Gateway immediately fails requests with \`502 Bad Gateway\` or \`503 Service Unavailable\` in <5ms with error code \`CIRCUIT_OPEN\`, cutting off traffic to a downstream service or third-party cloud provider.

## Telemetry Signals
- Prometheus \`error_rate_5xx\` jumps sharply on \`api-gateway\` while \`p99_latency_ms\` drops unusually low (fail-fast behavior).
- Pod logs contain \`CIRCUIT_BREAKER_OPEN\`, \`ECONNREFUSED\`, or \`upstream prematurely closed connection\` from the target backend.
- Often triggered by a downstream crash, expired TLS certificate, or bad upstream deployment returning >50% 5xx responses.

## Immediate Mitigation
1. Confirm whether the downstream target is actually unhealthy (check its pod logs and recent deployments) before resetting the breaker.
2. Do not force-close the circuit breaker while the downstream is failing; instead fix/roll back the broken downstream service first.
3. Verify half-open probe traffic succeeds once downstream health recovers.

## Permanent Fix
1. Tune circuit breaker thresholds (minimum request volume, error percentage window, and half-open probe interval) so brief 2-second blips do not trip sustained lockouts.
2. Configure fallback responses (stale-while-revalidate cache from Redis) for read endpoints when circuits open.
3. Separate circuit breakers per tenant/provider so one failing cloud provider never trips routes for healthy providers.
`,

  "RB-12-apigw-rate-limit-429-storm.md": `---
doc_id: RB-12
title: API Gateway Token-Bucket Rate Limit (429) & Tenant Quota Burst
service_tag: api-gateway
---

## Symptoms
Legitimate enterprise tenants receive bursts of \`429 Too Many Requests\` errors (\`RATE_LIMIT_EXCEEDED\`) across API endpoints, breaking webhooks and UI polling.

## Telemetry Signals
- Prometheus \`error_rate_5xx\` stays low, while 429 response counts spike sharply on \`api-gateway\`.
- Pod logs show \`RATE_LIMIT_EXCEEDED\` concentrated on specific \`tenant_id\` keys or a shared NAT IP key.
- Caused by either a misconfigured Redis Lua token-bucket deployment (e.g., burst capacity set too low), a runaway client polling loop, or missing \`X-Forwarded-For\` trust causing all users behind a load balancer to share one bucket.

## Immediate Mitigation
1. Inspect gateway logs to determine whether 429s affect one noisy tenant or all tenants globally.
2. If all tenants are throttled on one IP key, verify \`trust proxy\` / \`X-Forwarded-For\` headers and roll back any recent rate-limiter config change.
3. If a single enterprise tenant has a legitimate burst event, temporarily raise their Redis quota override key and include \`Retry-After\` headers.

## Permanent Fix
1. Key rate limits by authenticated \`tenant_id\` + route class rather than raw client IP behind shared corporate NATs.
2. Use atomic Redis Lua token-bucket scripts with configurable burst allowance and unit-test edge cases in Jest.
3. Return standard \`X-RateLimit-Remaining\` and \`Retry-After\` headers so clients back off cleanly.
`,

  "RB-13-bullmq-stalled-workers.md": `---
doc_id: RB-13
title: BullMQ Stalled Jobs & Worker Lock Expiration
service_tag: bullmq
---

## Symptoms
Asynchronous provisioning and webhook jobs fail repeatedly with \`job stalled more than allowable limit\` or execute duplicate side effects across multiple workers.

## Telemetry Signals
- Prometheus \`queue_depth\` grows steadily while job failure rate climbs and worker \`cpu_utilization\` sits near 100%.
- Pod logs contain \`Missing lock for job\`, \`job stalled more than allowable limit\`, or \`Lock renewal failed\`.
- Usually caused by synchronous CPU-heavy code blocking the Node.js event loop longer than BullMQ's \`lockDuration\` (default 30s), preventing heartbeat lock renewal.

## Immediate Mitigation
1. Scale BullMQ worker replicas horizontally and reduce per-worker \`concurrency\` so each event loop stays responsive.
2. Increase \`lockDuration\` (e.g., from 30000ms to 60000ms) only as a short-term stopgap for legitimately long I/O tasks.
3. Check Redis latency (\`RB-03\`) to ensure lock-renewal heartbeats aren't timing out in Redis.

## Permanent Fix
1. Break long synchronous processing into smaller chunked steps or offload CPU-bound loops to Node.js Worker Threads / sandboxed BullMQ processors.
2. Enforce strict idempotency keys on all job handlers so stalled-job retries never create duplicate cloud resources or double charges.
3. Alert on BullMQ \`stalled\` event counts > 0 per minute.
`,

  "RB-14-bullmq-dlq-spike.md": `---
doc_id: RB-14
title: BullMQ Dead-Letter Queue (DLQ) Surge & Poison-Pill Payloads
service_tag: bullmq
---

## Symptoms
Jobs exhaust all retry attempts and flood the failed/dead-letter queue (DLQ). Customer-facing async workflows (webhooks, billing syncs, VM provisioning) silently stop completing.

## Telemetry Signals
- Prometheus \`queue_depth\` on \`failed\` / \`dlq\` spikes rapidly while \`error_rate_5xx\` on upstream APIs remains flat.
- Pod logs contain \`ValidationError\`, \`UnrecoverableError\`, or \`JSON parse error\` repeating across exact retry backoff intervals on specific job IDs.
- Recent producer schema change emitted malformed payloads ("poison pills") that workers cannot deserialize.

## Immediate Mitigation
1. Sample 5–10 failed job payloads and stack traces from the DLQ to distinguish transient downstream outages from deterministic schema bugs.
2. Pause auto-replaying the DLQ until the schema mismatch or consumer bug is patched—replaying poison pills wastes worker capacity.
3. Roll back the producer deployment if a newly introduced payload format broke backward compatibility.

## Permanent Fix
1. Validate all job payloads at enqueue time using shared Zod schemas before pushing to BullMQ.
2. Throw BullMQ \`UnrecoverableError\` for deterministic 4xx/schema validation errors so poison pills skip exponential retries and move straight to DLQ.
3. Build an idempotent DLQ replay tool with payload transformation support and alert when DLQ growth exceeds 10 jobs/5m.
`,

  "RB-15-bullmq-backlog-consumer-lag.md": `---
doc_id: RB-15
title: BullMQ Queue Depth Backlog & Consumer Throughput Bottleneck
service_tag: bullmq
---

## Symptoms
Async job completion SLA degrades from seconds to 15+ minutes. Scheduled compute actions and webhook notifications arrive heavily delayed, though jobs eventually succeed without errors.

## Telemetry Signals
- Prometheus \`queue_depth\` on \`waiting\` climbs continuously (e.g., >10,000 jobs) while \`error_rate_5xx\` stays near 0%.
- Worker \`cpu_utilization\` is low (<30%), indicating I/O-bound waiting (slow external APIs or overly low worker \`concurrency\`) rather than CPU exhaustion.
- Often triggered by a sudden multi-tenant batch spike, an external API rate-limiter throttling workers, or a single shared queue letting slow bulk jobs starve fast interactive jobs (head-of-line blocking).

## Immediate Mitigation
1. Scale worker deployment replicas immediately and verify Redis/MySQL connection pool headroom before increasing concurrency.
2. Inspect active job types to see if one noisy tenant's bulk batch is starving all other tenants.
3. Temporarily throttle or pause low-priority bulk producers until the waiting queue drains below SLA.

## Permanent Fix
1. Split queues by priority/workload class (e.g., \`interactive-high\` vs. \`bulk-batch\`) to eliminate head-of-line blocking.
2. Implement per-tenant fair queuing or BullMQ group/rate-limiter controls so one tenant cannot monopolize shared worker pools.
3. Configure Kubernetes HPA / KEDA to autoscale worker pods directly off Prometheus \`queue_depth\`.
`,
};

async function main() {
  const dir = path.resolve("data/runbooks");
  await fs.mkdir(dir, { recursive: true });

  for (const [filename, content] of Object.entries(RUNBOOKS)) {
    await fs.writeFile(path.join(dir, filename), content.trimStart(), "utf-8");
    console.log(`Wrote ${filename}`);
  }

  console.log(`\nCreated ${Object.keys(RUNBOOKS).length} runbooks in ${dir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});