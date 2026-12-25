import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname, "../.."),
  },
  serverExternalPackages: [
    "pg",
    "@modelcontextprotocol/sdk",
    "@langchain/langgraph",
    "@langchain/langgraph-checkpoint-postgres",
  ],
};

export default nextConfig;