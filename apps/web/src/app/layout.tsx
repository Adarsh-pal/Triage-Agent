import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OpsTriage — Agentic SRE Incident Triage Copilot",
  description:
    "Hybrid RAG (pgvector + BM25 RRF) + LangGraph.js + MCP Telemetry Server + HITL Remediation Gate",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}