import "dotenv/config";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createTelemetryMcpServer } from "./server.js";

async function main() {
  const server = createTelemetryMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("OpsTriage MCP Telemetry Server running on stdio");
}

main().catch((err) => {
  console.error("MCP stdio fatal error:", err);
  process.exit(1);
});