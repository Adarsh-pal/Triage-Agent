import { NextRequest } from "next/server";
import { z } from "zod";
import { resumeTriageRun } from "@agent/graph";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ApproveSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  editedParameters: z.record(z.string(), z.string()).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const body = ApproveSchema.parse(await req.json());

    const resumed = await resumeTriageRun(runId, {
      decision: body.decision,
      editedParameters: body.editedParameters,
    });

    return Response.json({
      runId,
      decision: body.decision,
      actionExecutionResult: resumed.actionExecutionResult,
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to resume triage run" },
      { status: 500 }
    );
  }
}