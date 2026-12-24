import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const MCP_URL = process.env.MCP_SERVER_URL ?? "http://localhost:4000/mcp";
const TOOL_TIMEOUT_MS = 5000;

export interface McpCallOutcome {
  result: unknown;
  isError: boolean;
  latencyMs: number;
}

export async function callMcpTool(
  name: string,
  args: Record<string, unknown>
): Promise<McpCallOutcome> {
  const t0 = performance.now();
  const client = new Client({ name: "opstriage-orchestrator", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL));

  try {
    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`MCP connect timeout (${TOOL_TIMEOUT_MS}ms)`)), TOOL_TIMEOUT_MS)
      ),
    ]);

    const res = await Promise.race([
      client.callTool({ name, arguments: args }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`MCP tool '${name}' timeout (${TOOL_TIMEOUT_MS}ms)`)), TOOL_TIMEOUT_MS)
      ),
    ]);

    const rawText = (res.content as Array<{ type: string; text?: string }>)
      ?.find((c) => c.type === "text")
      ?.text;

    let parsed: unknown = rawText ?? res.content;
    if (typeof rawText === "string") {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    return {
      result: parsed,
      isError: Boolean(res.isError),
      latencyMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    return {
      result: { error: err instanceof Error ? err.message : String(err) },
      isError: true,
      latencyMs: Math.round(performance.now() - t0),
    };
  } finally {
    await client.close().catch(() => {});
  }
}