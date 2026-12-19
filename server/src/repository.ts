import { randomUUID } from 'node:crypto';
import { query, withTransaction } from './db.js';

export interface DocumentRow {
  id: string;
  slug: string;
  title: string;
  created_at: string;
  updated_at: string;
  last_seq: string;
  generation: number;
}

export interface SnapshotRow {
  id: string;
  document_id: string;
  seq: string;
  state: Buffer;
  byte_size: number;
  label: string | null;
  created_at: string;
}

export interface UpdateRow {
  seq: string;
  payload: Buffer;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base.length > 0 ? base : 'untitled';
}

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

export class DocumentRepository {
  async list(): Promise<Array<Pick<DocumentRow, 'slug' | 'title' | 'updated_at'>>> {
    const { rows } = await query<Pick<DocumentRow, 'slug' | 'title' | 'updated_at'>>(
      'SELECT slug, title, updated_at FROM documents ORDER BY updated_at DESC LIMIT 100',
    );
    return rows;
  }

  async getBySlug(slug: string): Promise<DocumentRow | null> {
    const { rows } = await query<DocumentRow>('SELECT * FROM documents WHERE slug = $1', [slug]);
    return rows[0] ?? null;
  }

  async create(title: string, requestedSlug?: string): Promise<DocumentRow> {
    const cleanTitle = title.trim().slice(0, 120) || 'Untitled document';
    const base = requestedSlug && isValidSlug(requestedSlug) ? requestedSlug : slugify(cleanTitle);

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
      const { rows } = await query<DocumentRow>(
        `INSERT INTO documents (id, slug, title) VALUES ($1, $2, $3)
         ON CONFLICT (slug) DO NOTHING RETURNING *`,
        [randomUUID(), slug, cleanTitle],
      );
      if (rows[0]) return rows[0];
    }
    throw new Error('could not allocate a unique document slug');
  }

  /** Latest snapshot plus every update written after it, in order. */
  async loadState(
    id: string,
  ): Promise<{ snapshot: SnapshotRow | null; updates: UpdateRow[] }> {
    const { rows: snapshots } = await query<SnapshotRow>(
      'SELECT * FROM document_snapshots WHERE document_id = $1 ORDER BY id DESC LIMIT 1',
      [id],
    );
    const snapshot = snapshots[0] ?? null;
    const fromSeq = snapshot ? Number(snapshot.seq) : 0;
    const { rows: updates } = await query<UpdateRow>(
      'SELECT seq, payload FROM document_updates WHERE document_id = $1 AND seq > $2 ORDER BY seq ASC',
      [id, fromSeq],
    );
    return { snapshot, updates };
  }

  /**
   * Append a batch of updates, assigning consecutive sequence numbers inside one
   * transaction. The caller serialises calls per document, so seq stays dense.
   */
  async appendUpdates(id: string, payloads: Uint8Array[], startSeq: number): Promise<number> {
    if (payloads.length === 0) return startSeq;
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ last_seq: string }>(
        'SELECT last_seq FROM documents WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (rows.length === 0) throw new Error(`document ${id} disappeared`);
      let seq = Number(rows[0].last_seq);
      for (const payload of payloads) {
        seq += 1;
        await client.query(
          'INSERT INTO document_updates (document_id, seq, payload) VALUES ($1, $2, $3)',
          [id, seq, Buffer.from(payload)],
        );
      }
      await client.query('UPDATE documents SET last_seq = $2, updated_at = now() WHERE id = $1', [
        id,
        seq,
      ]);
      return seq;
    });
  }

  async writeSnapshot(
    id: string,
    state: Uint8Array,
    seq: number,
    label: string | null,
  ): Promise<SnapshotRow> {
    const { rows } = await query<SnapshotRow>(
      `INSERT INTO document_snapshots (document_id, seq, state, byte_size, label)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [id, seq, Buffer.from(state), state.byteLength, label],
    );
    return rows[0];
  }

  async bumpGeneration(id: string): Promise<number> {
    const { rows } = await query<{ generation: number }>(
      'UPDATE documents SET generation = generation + 1, updated_at = now() WHERE id = $1 RETURNING generation',
      [id],
    );
    return rows[0]?.generation ?? 0;
  }

  async deleteUpdatesUpTo(id: string, seq: number): Promise<number> {
    const { rowCount } = await query(
      'DELETE FROM document_updates WHERE document_id = $1 AND seq <= $2',
      [id, seq],
    );
    return rowCount ?? 0;
  }

  async listSnapshots(id: string, limit = 50): Promise<Array<Omit<SnapshotRow, 'state'>>> {
    const { rows } = await query<Omit<SnapshotRow, 'state'>>(
      `SELECT id, document_id, seq, byte_size, label, created_at
       FROM document_snapshots WHERE document_id = $1 ORDER BY id DESC LIMIT $2`,
      [id, limit],
    );
    return rows;
  }

  async getSnapshot(id: string, snapshotId: number): Promise<SnapshotRow | null> {
    const { rows } = await query<SnapshotRow>(
      'SELECT * FROM document_snapshots WHERE document_id = $1 AND id = $2',
      [id, snapshotId],
    );
    return rows[0] ?? null;
  }

  async stats(id: string): Promise<{ updates: number; snapshots: number; bytes: number }> {
    const { rows } = await query<{ updates: string; snapshots: string; bytes: string }>(
      `SELECT
         (SELECT count(*) FROM document_updates WHERE document_id = $1) AS updates,
         (SELECT count(*) FROM document_snapshots WHERE document_id = $1) AS snapshots,
         (SELECT coalesce(sum(byte_size), 0) FROM document_snapshots WHERE document_id = $1) AS bytes`,
      [id],
    );
    return {
      updates: Number(rows[0]?.updates ?? 0),
      snapshots: Number(rows[0]?.snapshots ?? 0),
      bytes: Number(rows[0]?.bytes ?? 0),
    };
  }
}

export const documents = new DocumentRepository();
