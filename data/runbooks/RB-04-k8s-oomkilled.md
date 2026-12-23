---
doc_id: RB-04
title: Kubernetes Container OOMKilled (Exit Code 137)
service_tag: kubernetes
---

## Symptoms
Application pods restart repeatedly with status `OOMKilled` and termination `Exit Code 137`. In-flight HTTP requests drop abruptly with 502 Bad Gateway responses during traffic spikes or large payload exports.

## Telemetry Signals
- Prometheus `memory_usage_pct` climbs linearly toward 100% of container memory limit, then drops sharply on pod restart.
- Pod logs contain `FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory` or Kubernetes events report `Reason: OOMKilled (Exit Code 137)`.
- Recent deployments may have introduced unbounded in-memory caching, buffered large CSV/JSON exports in RAM, or omitted `--max-old-space-size`.

## Immediate Mitigation
1. Confirm termination reason via `kubectl describe pod <pod-name>` looking for `Last State: Terminated, Reason: OOMKilled, Exit Code: 137`.
2. Temporarily increase container `resources.limits.memory` by 50% and scale replica count to absorb traffic.
3. If triggered immediately after a release, roll back the deployment via `kubectl rollout undo deployment/<service>`.

## Permanent Fix
1. Stream large file exports and database cursors instead of buffering full result sets in Node.js heap memory.
2. Align Node.js `NODE_OPTIONS=--max-old-space-size` to 75% of the Kubernetes container memory limit so V8 triggers GC before the Linux OOM killer fires.
3. Capture heap snapshots under load tests and add memory-leak regression checks in staging.
