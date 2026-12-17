import pool from '../db/connection';

// Stage 4: chunked knowledge retrieval with optional pgvector embeddings and a
// lexical fallback. All queries filter by tenant_id; chunks inherit the tenant.

export interface KnowledgeChunkInput {
  chunkIndex: number;
  content: string;
  tokens: number;
}

export interface RetrievedChunk {
  knowledgeItemId: string;
  title: string;
  chunkIndex: number;
  content: string;
  score: number;
}

export function estimateTokens(text: string): number {
  return Math.ceil(String(text || '').length / 4);
}

// Split on paragraph and sentence boundaries into ~maxChars windows with a
// trailing overlap so a fact spanning two chunks still matches.
export function chunkText(text: string, maxChars = 1200, overlapChars = 180): KnowledgeChunkInput[] {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const safeMax = Math.max(200, maxChars);
  const safeOverlap = Math.max(0, Math.min(overlapChars, Math.floor(safeMax / 2)));

  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const pieces: string[] = [];
  for (const p of paragraphs) {
    if (p.length <= safeMax) {
      pieces.push(p);
      continue;
    }
    const sentences = p.split(/(?<=[.!?])\s+/).filter(Boolean);
    let buf = '';
    for (const s of sentences) {
      if (s.length > safeMax) {
        if (buf) {
          pieces.push(buf);
          buf = '';
        }
        for (let i = 0; i < s.length; i += safeMax - safeOverlap) {
          pieces.push(s.slice(i, i + safeMax));
        }
        continue;
      }
      if (buf && buf.length + s.length + 1 > safeMax) {
        pieces.push(buf);
        buf = s;
      } else {
        buf = buf ? `${buf} ${s}` : s;
      }
    }
    if (buf) pieces.push(buf);
  }

  const chunks: KnowledgeChunkInput[] = [];
  let carry = '';
  for (const piece of pieces) {
    let content = carry ? `${carry}\n${piece}` : piece;
    if (content.length > safeMax) {
      content = content.slice(0, safeMax);
    }
    while (content.length > safeMax) {
      chunks.push({ chunkIndex: chunks.length, content: content.slice(0, safeMax), tokens: estimateTokens(content.slice(0, safeMax)) });
      content = content.slice(safeMax - safeOverlap);
    }
    chunks.push({ chunkIndex: chunks.length, content, tokens: estimateTokens(content) });
    carry = content.slice(Math.max(0, content.length - safeOverlap)).trim();
  }
  return chunks.filter((c) => c.content.trim().length > 0);
}

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'with', 'this', 'that', 'have', 'has',
  'was', 'were', 'what', 'how', 'can', 'could', 'would', 'should', 'about', 'from', 'they', 'them',
  'their', 'there', 'here', 'please', 'hello', 'thanks', 'thank', 'into', 'our', 'will', 'does',
]);

// Pure lexical ranker used as the fallback when embeddings are unavailable.
export function lexicalRank(
  query: string,
  chunks: { knowledgeItemId: string; title?: string; chunkIndex: number; content: string }[],
  topK = 5
): RetrievedChunk[] {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return [];
  const qSet = new Set(qTokens);
  const scored = chunks.map((c) => {
    const hay = tokenize(`${c.title || ''} ${c.content}`);
    const unique = new Set(hay);
    let hits = 0;
    for (const t of qSet) if (unique.has(t)) hits += 1;
    const titleHit = c.title && tokenize(c.title).some((t) => qSet.has(t)) ? 0.5 : 0;
    return {
      knowledgeItemId: c.knowledgeItemId,
      title: c.title || 'Knowledge',
      chunkIndex: c.chunkIndex,
      content: c.content,
      score: hits + titleHit,
    };
  });
  return scored
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, topK));
}

async function hasVectorSupport(): Promise<boolean> {
  try {
    const res = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'knowledge_chunks' AND column_name = 'embedding'`
    );
    return res.rows.length > 0;
  } catch {
    return false;
  }
}

async function embedTexts(texts: string[], settings: any): Promise<number[][] | null> {
  const provider = String(settings?.ai_provider || '');
  const apiKey = String(settings?.ai_api_key || '').trim();
  const baseUrl = String(settings?.ai_api_url || '').trim();
  // Embeddings need an OpenAI-compatible /embeddings endpoint. Use the
  // workspace's own compatible endpoint, or a platform OPENAI_API_KEY.
  const key = apiKey || process.env.OPENAI_API_KEY || '';
  if (!key) return null;
  if (!apiKey && !process.env.EMBEDDING_BASE_URL) return null;
  if (provider && !['openai', 'custom', 'ollama', 'lmstudio'].includes(provider) && !apiKey) return null;
  try {
    const OpenAI = (await import('openai')).default;
    const client = new OpenAI({
      apiKey: key,
      baseURL: baseUrl || process.env.EMBEDDING_BASE_URL || undefined,
      timeout: 15000,
      maxRetries: 0,
    });
    const model = process.env.EMBEDDING_MODEL || 'text-embedding-3-small';
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 64) {
      const batch = texts.slice(i, i + 64).map((t) => t.slice(0, 8000));
      const res = await client.embeddings.create({ model, input: batch });
      const sorted = [...res.data].sort((a, b) => a.index - b.index);
      for (const item of sorted) out.push(item.embedding);
    }
    return out;
  } catch (err: any) {
    console.error('Embedding request failed (falling back to lexical):', err?.message || err);
    return null;
  }
}

function vectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? Number(n).toFixed(6) : '0')).join(',')}]`;
}

// (Re)index one knowledge item. Safe to call repeatedly; on any missing table
// or provider error it returns { indexed: false } and never throws.
export async function indexKnowledgeItem(
  tenantId: string,
  item: { id: string; title?: string; content?: string; is_active?: boolean },
  settings?: any
): Promise<{ indexed: boolean; chunks: number; embedded: boolean; reason?: string }> {
  try {
    await pool.query('DELETE FROM knowledge_chunks WHERE tenant_id = $1 AND knowledge_item_id = $2', [tenantId, item.id]);
    if (item.is_active === false) return { indexed: true, chunks: 0, embedded: false };
    const chunks = chunkText(String(item.content || ''));
    if (chunks.length === 0) return { indexed: true, chunks: 0, embedded: false };

    let embeddings: number[][] | null = null;
    if (await hasVectorSupport()) {
      embeddings = await embedTexts(chunks.map((c) => c.content), settings || {});
    }

    for (let i = 0; i < chunks.length; i += 1) {
      const c = chunks[i];
      const vec = embeddings && embeddings[i] && embeddings[i].length === 1536 ? embeddings[i] : null;
      if (vec) {
        await pool.query(
          `INSERT INTO knowledge_chunks (tenant_id, knowledge_item_id, chunk_index, content, tokens, embedding_model, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7::vector)`,
          [tenantId, item.id, c.chunkIndex, c.content, c.tokens, process.env.EMBEDDING_MODEL || 'text-embedding-3-small', vectorLiteral(vec)]
        );
      } else {
        await pool.query(
          `INSERT INTO knowledge_chunks (tenant_id, knowledge_item_id, chunk_index, content, tokens)
           VALUES ($1, $2, $3, $4, $5)`,
          [tenantId, item.id, c.chunkIndex, c.content, c.tokens]
        );
      }
    }
    return { indexed: true, chunks: chunks.length, embedded: Boolean(embeddings) };
  } catch (err: any) {
    return { indexed: false, chunks: 0, embedded: false, reason: err?.message || 'index failed' };
  }
}

export async function indexAllKnowledge(tenantId: string, settings?: any): Promise<{ items: number; chunks: number; embedded: number; failed: number }> {
  let items = 0;
  let chunks = 0;
  let embedded = 0;
  let failed = 0;
  try {
    const res = await pool.query('SELECT id, title, content, is_active FROM knowledge_items WHERE tenant_id = $1', [tenantId]);
    for (const item of res.rows) {
      items += 1;
      const r = await indexKnowledgeItem(tenantId, item, settings);
      if (!r.indexed) failed += 1;
      chunks += r.chunks;
      if (r.embedded) embedded += 1;
    }
  } catch {
    failed += 1;
  }
  return { items, chunks, embedded, failed };
}

export async function retrieveKnowledge(
  tenantId: string,
  query: string,
  opts: { topK?: number; maxChars?: number; settings?: any } = {}
): Promise<RetrievedChunk[]> {
  const topK = Math.min(Math.max(opts.topK ?? 5, 1), 12);
  const maxChars = Math.min(Math.max(opts.maxChars ?? 6000, 500), 12000);
  const q = String(query || '').trim();
  if (!q) return [];

  // 1. Vector search when embeddings exist and can be produced.
  if (await hasVectorSupport()) {
    const vectors = await embedTexts([q], opts.settings || {});
    if (vectors && vectors[0] && vectors[0].length === 1536) {
      try {
        const res = await pool.query(
          `SELECT c.knowledge_item_id, c.chunk_index, c.content, k.title,
                  1 - (c.embedding <=> $2::vector) AS score
           FROM knowledge_chunks c
           JOIN knowledge_items k ON k.id = c.knowledge_item_id AND k.tenant_id = c.tenant_id
           WHERE c.tenant_id = $1 AND c.embedding IS NOT NULL AND k.is_active = true
           ORDER BY c.embedding <=> $2::vector
           LIMIT $3`,
          [tenantId, vectorLiteral(vectors[0]), topK]
        );
        if (res.rows.length > 0) {
          let used = 0;
          const out: RetrievedChunk[] = [];
          for (const r of res.rows) {
            const content = String(r.content || '');
            if (used + content.length > maxChars) break;
            used += content.length;
            out.push({
              knowledgeItemId: r.knowledge_item_id,
              title: r.title || 'Knowledge',
              chunkIndex: r.chunk_index,
              content,
              score: Number(r.score || 0),
            });
          }
          return out;
        }
      } catch (err: any) {
        console.error('Vector search failed, falling back to lexical:', err?.message || err);
      }
    }
  }

  // 2. Lexical fallback over chunks (or items if chunks are not built yet).
  try {
    const chunksRes = await pool.query(
      `SELECT c.knowledge_item_id, c.chunk_index, c.content, k.title
       FROM knowledge_chunks c
       JOIN knowledge_items k ON k.id = c.knowledge_item_id AND k.tenant_id = c.tenant_id
       WHERE c.tenant_id = $1 AND k.is_active = true
       ORDER BY c.knowledge_item_id, c.chunk_index
       LIMIT 600`,
      [tenantId]
    );
    let poolChunks = chunksRes.rows.map((r: any) => ({
      knowledgeItemId: r.knowledge_item_id,
      title: r.title,
      chunkIndex: Number(r.chunk_index),
      content: String(r.content || ''),
    }));
    if (poolChunks.length === 0) {
      const items = await pool.query(
        'SELECT id, title, content FROM knowledge_items WHERE tenant_id = $1 AND is_active = true ORDER BY sort_order, created_at',
        [tenantId]
      );
      poolChunks = items.rows.flatMap((r: any) =>
        chunkText(String(r.content || '')).map((c) => ({
          knowledgeItemId: r.id,
          title: r.title,
          chunkIndex: c.chunkIndex,
          content: c.content,
        }))
      );
    }
    const ranked = lexicalRank(q, poolChunks, topK);
    let used = 0;
    const out: RetrievedChunk[] = [];
    for (const c of ranked) {
      if (used + c.content.length > maxChars) break;
      used += c.content.length;
      out.push(c);
    }
    return out;
  } catch {
    return [];
  }
}

export async function indexingStatus(tenantId: string): Promise<{
  items: number;
  indexedItems: number;
  chunks: number;
  pgvector: boolean;
  lastIndexedAt: string | null;
}> {
  try {
    const [items, indexed, chunks, last] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS n FROM knowledge_items WHERE tenant_id = $1', [tenantId]),
      pool.query('SELECT COUNT(DISTINCT knowledge_item_id)::int AS n FROM knowledge_chunks WHERE tenant_id = $1', [tenantId]),
      pool.query('SELECT COUNT(*)::int AS n FROM knowledge_chunks WHERE tenant_id = $1', [tenantId]),
      pool.query('SELECT MAX(created_at) AS t FROM knowledge_chunks WHERE tenant_id = $1', [tenantId]),
    ]);
    return {
      items: items.rows[0]?.n || 0,
      indexedItems: indexed.rows[0]?.n || 0,
      chunks: chunks.rows[0]?.n || 0,
      pgvector: await hasVectorSupport(),
      lastIndexedAt: last.rows[0]?.t || null,
    };
  } catch {
    return { items: 0, indexedItems: 0, chunks: 0, pgvector: false, lastIndexedAt: null };
  }
}
