import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const MCP_URL = process.env.MCP_SERVER_URL ?? "http://localhost:4000/mcp";

async function main() {
  const client = new Client({ name: "opstriage-test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL));

  await client.connect(transport);

  const { tools } = await client.listTools();
  console.log("Registered MCP Tools:", tools.map((t) => t.name));

  console.log("\n1) Calling query_prometheus_metrics (redis / memory_usage_pct)...");
  const promRes = await client.callTool({
    name: "query_prometheus_metrics",
    arguments: { service: "redis", metric: "memory_usage_pct", windowMinutes: 30 },
  });
  console.log((promRes.content as Array<{ text: string }>)[0].text);

  console.log("\n2) Calling fetch_pod_logs (checkout-service)...");
  const logRes = await client.callTool({
    name: "fetch_pod_logs",
    arguments: { service: "checkout-service", severity: "ERROR", limit: 5 },
  });
  console.log((logRes.content as Array<{ text: string }>)[0].text);

  console.log("\n3) Calling get_recent_deployments (checkout-service)...");
  const depRes = await client.callTool({
    name: "get_recent_deployments",
    arguments: { service: "checkout-service", hoursBack: 24 },
  });
  console.log((depRes.content as Array<{ text: string }>)[0].text);

  console.log("\n4) Testing HITL Security Boundary (unapproved write must be rejected)...");
  const blockedRes = await client.callTool({
    name: "execute_remediation_action",
    arguments: {
      runId: "00000000-0000-0000-0000-000000000000",
      actionType: "CREATE_ROLLBACK_PR",
      targetService: "checkout-service",
      parameters: { revertCommit: "8f3a1c9" },
    },
  });
  console.log("isError:", blockedRes.isError, (blockedRes.content as Array<{ text: string }>)[0].text);

  await client.close();
}

main().catch((err) => {
  console.error("MCP test failed:", err);
  process.exit(1);
});