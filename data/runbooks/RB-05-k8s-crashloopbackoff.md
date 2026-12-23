---
doc_id: RB-05
title: Kubernetes CrashLoopBackOff on Startup Config or Secret Error
service_tag: kubernetes
---

## Symptoms
Newly rolled-out pods fail to reach Ready state and cycle through `Error` and `CrashLoopBackOff`. Deployment rollouts stall while older replicas remain overloaded or unavailable.

## Telemetry Signals
- Prometheus `error_rate_5xx` spikes if bad pods replace healthy ones, or available replica count drops below desired count.
- Pod logs (`kubectl logs --previous`) contain `Missing required environment variable`, `EACCES: permission denied`, or `SyntaxError` during bootstrap.
- Recent deployments modified `ConfigMap`, Kubernetes `Secret` keys, or Zod environment validation schemas.

## Immediate Mitigation
1. Inspect previous container crash output via `kubectl logs <pod> --previous`.
2. Immediately roll back the broken deployment revision with `kubectl rollout undo deployment/<service>`.
3. Verify referenced `ConfigMap` and `Secret` keys exist in the target namespace using `kubectl describe pod <pod>`.

## Permanent Fix
1. Enforce `maxUnavailable: 0` and `maxSurge: 1` in Kubernetes `RollingUpdate` strategy so failing new pods never terminate healthy replicas.
2. Validate environment schemas and secret presence in CI/ArgoCD pre-sync hooks before production promotion.
3. Version ConfigMaps immutably so rollbacks automatically restore matching configuration.
