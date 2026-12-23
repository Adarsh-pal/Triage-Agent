import { pool } from "./db.js";
import { embedQuery } from "./embed.js";

export type SearchMode = "hybrid" | "vector_only";

export interface RunbookSearchResult {
  id: string;
  docId: string;
  title: string;
  sectionHeading: string;
  serviceTag: string;
  content: string;
  score: number;
  vectorRank: number | null;
  keywordRank: number | null;
}

export async function searchRunbooks(
  query: string,
  options: { mode?: SearchMode; serviceTag?: string | null; limit?: number } = {}
): Promise<RunbookSearchResult[]> {
  const { mode = "hybrid", serviceTag = null, limit = 5 } = options;
  const queryVec = JSON.stringify(await embedQuery(query));

  if (mode === "vector_only") {
    const { rows } = await pool.query(
      `
      SELECT
        id,
        doc_id AS "docId",
        title,
        section_heading AS "sectionHeading",
        service_tag AS "serviceTag",
        content,
        (1 - (embedding <=> $1::vector))::float AS score,
        ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector)::int AS "vectorRank",
        NULL::int AS "keywordRank"
      FROM runbook_chunks
      WHERE ($2::text IS NULL OR service_tag = $2)
      ORDER BY embedding <=> $1::vector
      LIMIT $3
      `,
      [queryVec, serviceTag, limit]
    );
    return rows;
  }

  // Hybrid Reciprocal Rank Fusion (k = 60)
  const { rows } = await pool.query(
    `
    WITH parsed_query AS (
      SELECT replace(plainto_tsquery('english', $2)::text, ' & ', ' | ')::tsquery AS q
    ),
    vector_search AS (
      SELECT
        id,
        ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector) AS v_rank
      FROM runbook_chunks
      WHERE ($3::text IS NULL OR service_tag = $3)
      ORDER BY embedding <=> $1::vector
      LIMIT 15
    ),
    keyword_search AS (
      SELECT
        c.id,
        ROW_NUMBER() OVER (
          ORDER BY ts_rank(c.fts, pq.q) DESC
        ) AS k_rank
      FROM runbook_chunks c, parsed_query pq
      WHERE pq.q <> ''::tsquery
        AND c.fts @@ pq.q
        AND ($3::text IS NULL OR c.service_tag = $3)
      ORDER BY ts_rank(c.fts, pq.q) DESC
      LIMIT 15
    )
    SELECT
      c.id,
      c.doc_id AS "docId",
      c.title,
      c.section_heading AS "sectionHeading",
      c.service_tag AS "serviceTag",
      c.content,
      (COALESCE(1.0 / (60 + v.v_rank), 0.0) + COALESCE(1.0 / (60 + k.k_rank), 0.0))::float AS score,
      v.v_rank::int AS "vectorRank",
      k.k_rank::int AS "keywordRank"
    FROM runbook_chunks c
    LEFT JOIN vector_search v ON c.id = v.id
    LEFT JOIN keyword_search k ON c.id = k.id
    WHERE v.id IS NOT NULL OR k.id IS NOT NULL
    ORDER BY score DESC
    LIMIT $4
    `,
    [queryVec, query, serviceTag, limit]
  );

  return rows;
}