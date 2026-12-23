---
doc_id: RB-11
title: API Gateway Circuit Breaker Open & 502 Bad Gateway Storm
service_tag: api-gateway
---

## Symptoms
API Gateway immediately fails requests with `502 Bad Gateway` or `503 Service Unavailable` in <5ms with error code `CIRCUIT_OPEN`, cutting off traffic to a downstream service or third-party cloud provider.

## Telemetry Signals
- Prometheus `error_rate_5xx` jumps sharply on `api-gateway` while `p99_latency_ms` drops unusually low (fail-fast behavior).
- Pod logs contain `CIRCUIT_BREAKER_OPEN`, `ECONNREFUSED`, or `upstream prematurely closed connection` from the target backend.
- Often triggered by a downstream crash, expired TLS certificate, or bad upstream deployment returning >50% 5xx responses.

## Immediate Mitigation
1. Confirm whether the downstream target is actually unhealthy (check its pod logs and recent deployments) before resetting the breaker.
2. Do not force-close the circuit breaker while the downstream is failing; instead fix/roll back the broken downstream service first.
3. Verify half-open probe traffic succeeds once downstream health recovers.

## Permanent Fix
1. Tune circuit breaker thresholds (minimum request volume, error percentage window, and half-open probe interval) so brief 2-second blips do not trip sustained lockouts.
2. Configure fallback responses (stale-while-revalidate cache from Redis) for read endpoints when circuits open.
3. Separate circuit breakers per tenant/provider so one failing cloud provider never trips routes for healthy providers.
