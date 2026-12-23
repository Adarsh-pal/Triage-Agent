import { pool } from "./db.js";
import { searchRunbooks } from "./search.js";

const QUERIES = [
  "ER_LOCK_WAIT_TIMEOUT on orders table causing 504s",
  "OOM command not allowed when used memory > maxmemory",
  "pods restarting with Exit Code 137 JavaScript heap out of memory",
  "BullMQ Missing lock for job stalled more than allowable limit",
  "API gateway failing in 3ms with CIRCUIT_OPEN 502 errors",
];

async function main() {
  for (const q of QUERIES) {
    console.log(`\n==================================================`);
    console.log(`QUERY: "${q}"`);

    for (const mode of ["vector_only", "hybrid"] as const) {
      const t0 = performance.now();
      const results = await searchRunbooks(q, { mode, limit: 3 });
      const ms = Math.round(performance.now() - t0);

      console.log(`\n--- Mode: ${mode.toUpperCase()} (${ms}ms) ---`);
      results.forEach((r, idx) => {
        console.log(
          `${idx + 1}. [${r.docId} §${r.sectionHeading}] (${r.serviceTag}) | score=${r.score.toFixed(4)} | vRank=${r.vectorRank ?? "-"} | kRank=${r.keywordRank ?? "-"}`
        );
      });
    }
  }
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});