import "dotenv/config";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createTelemetryMcpServer } from "./server.js";

const app = express();
app.use(express.json());

const PORT = Number(process.env.MCP_PORT ?? 4000);

app.get("/health", (_req, res) => {
  res.json({ status: "ok", server: "opstriage-telemetry-mcp" });
});

app.post("/mcp", async (req, res) => {
  // Ensure stateless JSON-RPC works cleanly with both SDK clients and curl
  if (!req.headers.accept || !req.headers.accept.includes("application/json")) {
    req.headers.accept = "application/json, text/event-stream";
    req.rawHeaders.push("Accept", "application/json, text/event-stream");
  }

  const server = createTelemetryMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("MCP HTTP error:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal MCP server error" },
        id: null,
      });
    }
  }
});

app.listen(PORT, () => {
  console.log(`OpsTriage MCP Telemetry Server (Streamable HTTP) listening on http://localhost:${PORT}/mcp`);
});