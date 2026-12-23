---
doc_id: RB-02
title: Redis Connection Pool Saturation & Client Refusals
service_tag: redis
---

## Symptoms
Backend NestJS microservices throw `ERR max number of clients reached` or `ECONNRESET` when attempting to acquire Redis connections. Health checks flap across multiple pods simultaneously.

## Telemetry Signals
- Prometheus `db_active_conns` on `redis` approaches `maxclients` (default 10000) or pod-level pool ceiling.
- Pod logs contain `ERR max number of clients reached` or `Connection is closed`.
- Recent deployments may have created per-request `ioredis` clients instead of reusing a singleton connection pool, or opened leaked Pub/Sub subscribers.

## Immediate Mitigation
1. Run `CLIENT LIST` on Redis to identify which service IP or client name holds idle or leaked connections.
2. Disconnect idle leaked clients via `CLIENT KILL TYPE normal IDLE 300` and temporarily raise `maxclients` if host file descriptors allow.
3. Restart offending worker pods to clear leaked Pub/Sub sockets.

## Permanent Fix
1. Enforce singleton Redis connection pooling in NestJS dependency injection modules and forbid instantiating `new Redis()` inside request handlers.
2. Configure `timeout 300` and `tcp-keepalive 60` on the Redis server to reap dead sockets automatically.
3. Alert when Redis connected clients exceed 75% of `maxclients`.
