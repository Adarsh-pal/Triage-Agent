---
doc_id: RB-12
title: API Gateway Token-Bucket Rate Limit (429) & Tenant Quota Burst
service_tag: api-gateway
---

## Symptoms
Legitimate enterprise tenants receive bursts of `429 Too Many Requests` errors (`RATE_LIMIT_EXCEEDED`) across API endpoints, breaking webhooks and UI polling.

## Telemetry Signals
- Prometheus `error_rate_5xx` stays low, while 429 response counts spike sharply on `api-gateway`.
- Pod logs show `RATE_LIMIT_EXCEEDED` concentrated on specific `tenant_id` keys or a shared NAT IP key.
- Caused by either a misconfigured Redis Lua token-bucket deployment (e.g., burst capacity set too low), a runaway client polling loop, or missing `X-Forwarded-For` trust causing all users behind a load balancer to share one bucket.

## Immediate Mitigation
1. Inspect gateway logs to determine whether 429s affect one noisy tenant or all tenants globally.
2. If all tenants are throttled on one IP key, verify `trust proxy` / `X-Forwarded-For` headers and roll back any recent rate-limiter config change.
3. If a single enterprise tenant has a legitimate burst event, temporarily raise their Redis quota override key and include `Retry-After` headers.

## Permanent Fix
1. Key rate limits by authenticated `tenant_id` + route class rather than raw client IP behind shared corporate NATs.
2. Use atomic Redis Lua token-bucket scripts with configurable burst allowance and unit-test edge cases in Jest.
3. Return standard `X-RateLimit-Remaining` and `Retry-After` headers so clients back off cleanly.
