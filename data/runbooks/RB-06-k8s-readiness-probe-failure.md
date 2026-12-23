---
doc_id: RB-06
title: Kubernetes Readiness Probe Failures & 503 Endpoint Drain
service_tag: kubernetes
---

## Symptoms
Ingress and API Gateway return `503 Service Unavailable (no healthy upstream)` even though pods are running and not restarting. Service endpoints list shrinks to zero.

## Telemetry Signals
- Prometheus `error_rate_5xx` jumps to >20% while `cpu_utilization` spikes above 90% due to event-loop blocking or downstream slowness.
- Kubernetes events show `Readiness probe failed: HTTP probe failed with statuscode: 500` or `context deadline exceeded`.
- The `/health/ready` endpoint often performs a deep synchronous check against a degraded downstream dependency (MySQL/Redis), causing cascading endpoint eviction.

## Immediate Mitigation
1. Check endpoint membership via `kubectl get endpoints <service>` and inspect probe events via `kubectl describe pod <pod>`.
2. Temporarily relax `timeoutSeconds` and `failureThreshold` on the readiness probe if pods are healthy but under transient CPU load.
3. Scale deployment replicas horizontally to relieve event-loop saturation.

## Permanent Fix
1. Separate `/health/live` (process responsiveness only) from `/health/ready` and never fail liveness/readiness probes on transient third-party outages.
2. Move CPU-intensive synchronous work (crypto, JSON parsing of multi-MB payloads) off the Node.js main thread into worker threads.
3. Configure PodDisruptionBudgets (PDB) and HorizontalPodAutoscaler (HPA) scaling at 65% CPU utilization.
