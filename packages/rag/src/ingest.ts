import fs from "node:fs/promises";
import path from "node:path";
import { pool } from "./db.js";
import { embedDocument } from "./embed.js";

interface ParsedChunk {
  docId: string;
  title: string;
  serviceTag: string;
  sectionHeading: string;
  content: string;
  tokenCount: number;
}

function parseRunbookMarkdown(raw: string, filename: string): ParsedChunk[] {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!fmMatch) {
    throw new Error(`Missing frontmatter in ${filename}`);
  }

  const meta: Record<string, string> = {};
  for (const line of fmMatch[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx !== -1) {
      meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }

  const { doc_id: docId, title, service_tag: serviceTag } = meta;
  if (!docId || !title || !serviceTag) {
    throw new Error(`Incomplete frontmatter in ${filename}`);
  }

  const body = fmMatch[2].trim();
  const sections = body.split(/^##\s+/m).filter(Boolean);

  return sections.map((block) => {
    const lines = block.trim().split(/\r?\n/);
    const sectionHeading = lines[0].trim();
    const content = lines.slice(1).join("\n").trim();
    const tokenCount = Math.ceil(content.split(/\s+/).length * 1.3);

    return { docId, title, serviceTag, sectionHeading, content, tokenCount };
  });
}

async function main() {
  const runbooksDir = path.resolve("data/runbooks");
  const files = (await fs.readdir(runbooksDir)).filter((f) => f.endsWith(".md")).sort();

  if (files.length === 0) {
    throw new Error(`No .md runbooks found in ${runbooksDir}`);
  }

  console.log(`Found ${files.length} runbook(s). Parsing and embedding...`);
  let totalChunks = 0;

  for (const file of files) {
    const raw = await fs.readFile(path.join(runbooksDir, file), "utf-8");
    const chunks = parseRunbookMarkdown(raw, file);

    for (const chunk of chunks) {
      const contextualText = `[${chunk.docId}] ${chunk.title} — ${chunk.sectionHeading}\nService: ${chunk.serviceTag}\n\n${chunk.content}`;
      const embedding = await embedDocument(
        `${chunk.title} - ${chunk.sectionHeading}`,
        contextualText
      );

      await pool.query(
        `
        INSERT INTO runbook_chunks
          (doc_id, title, section_heading, service_tag, content, token_count, embedding)
        VALUES
          ($1, $2, $3, $4, $5, $6, $7::vector)
        ON CONFLICT (doc_id, section_heading)
        DO UPDATE SET
          title = EXCLUDED.title,
          service_tag = EXCLUDED.service_tag,
          content = EXCLUDED.content,
          token_count = EXCLUDED.token_count,
          embedding = EXCLUDED.embedding
        `,
        [
          chunk.docId,
          chunk.title,
          chunk.sectionHeading,
          chunk.serviceTag,
          chunk.content,
          chunk.tokenCount,
          JSON.stringify(embedding),
        ]
      );

      totalChunks++;
      process.stdout.write(`.`);
      // Gentle pacing for Gemini free-tier RPM limits
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  console.log(`\nDone! Upserted ${totalChunks} chunks across ${files.length} runbook(s).`);
  await pool.end();
}

main().catch((err) => {
  console.error("Ingest failed:", err);
  process.exit(1);
});