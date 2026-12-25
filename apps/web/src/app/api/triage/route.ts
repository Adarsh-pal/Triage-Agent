import { NextRequest } from "next/server";
import { z } from "zod";
import { createTriageRunRow, getTriageGraph } from "@agent/graph";
import { pool } from "@rag/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RequestSchema = z.object({
  alertText: z.string().min(5, "Alert text must be at least 5 characters"),
  ragMode: z.enum(["hybrid", "vector_only"]).default("hybrid"),
});

export async function POST(req: NextRequest) {
  let body: z.infer<typeof RequestSchema>;
  try {
    body = RequestSchema.parse(await req.json());
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Invalid request payload" },
      { status: 400 }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      const t0 = performance.now();
      try {
        const runId = await createTriageRunRow(body.alertText);
        send("run_started", { runId, ragMode: body.ragMode });

        const graph = await getTriageGraph();
        const config = { configurable: { thread_id: runId } };

        const eventStream = await graph.stream(
          {
            runId,
            alertText: body.alertText,
            ragMode: body.ragMode,
            enableHitl: true,
          },
          { ...config, streamMode: "updates" }
        );

        for await (const chunk of eventStream) {
          for (const [nodeName, update] of Object.entries(chunk)) {
            if (nodeName === "__interrupt__") continue;
            send("node_update", {
              node: nodeName,
              update,
              elapsedMs: Math.round(performance.now() - t0),
            });
          }
        }

        const snapshot = await graph.getState(config);
        const totalLatencyMs = Math.round(performance.now() - t0);
        const values = snapshot.values as Record<string, unknown>;

        await pool.query(`UPDATE triage_runs SET latency_ms = $2 WHERE id = $1`, [
          runId,
          totalLatencyMs,
        ]);

        const isPausedForHitl = snapshot.next.includes("hitl_approval_node");
        if (isPausedForHitl && values.proposedAction) {
          send("approval_required", {
            runId,
            proposedAction: values.proposedAction,
          });
        }

        send("done", {
          runId,
          status: isPausedForHitl
            ? "AWAITING_APPROVAL"
            : (values.diagnosis as { status?: string } | null)?.status ?? "COMPLETED",
          totalLatencyMs,
          tokenUsage: values.tokenUsage ?? null,
        });
      } catch (err) {
        send("error", {
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}