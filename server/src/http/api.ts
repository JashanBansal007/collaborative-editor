import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { documents, isValidSlug } from '../repository.js';
import type { RoomManager } from '../ws/manager.js';

const createSchema = z.object({
  title: z.string().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).optional(),
});

const snapshotSchema = z.object({ label: z.string().max(80).optional() });

function asyncRoute(
  handler: (req: Request, res: Response) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

export function apiRouter(rooms: RoomManager): Router {
  const router = Router();

  router.get('/health', asyncRoute(async (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) });
  }));

  router.get('/docs', asyncRoute(async (_req, res) => {
    res.json({ documents: await documents.list() });
  }));

  router.post('/docs', asyncRoute(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid body', details: parsed.error.flatten() });
      return;
    }
    const doc = await documents.create(parsed.data.title, parsed.data.slug);
    res.status(201).json({ document: { slug: doc.slug, title: doc.title, created_at: doc.created_at } });
  }));

  router.get('/docs/:slug', asyncRoute(async (req, res) => {
    const { slug } = req.params;
    if (!isValidSlug(slug)) {
      res.status(400).json({ error: 'invalid slug' });
      return;
    }
    const doc = await documents.getBySlug(slug);
    if (!doc) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    // Sequential on purpose: one small host can run PGlite, which serialises
    // connections, and two concurrent queries there would deadlock.
    const snapshots = await documents.listSnapshots(doc.id, 20);
    const stats = await documents.stats(doc.id);
    res.json({
      document: {
        slug: doc.slug,
        title: doc.title,
        updated_at: doc.updated_at,
        generation: doc.generation,
      },
      versions: snapshots.map((s) => ({
        id: Number(s.id),
        seq: Number(s.seq),
        label: s.label,
        byte_size: s.byte_size,
        created_at: s.created_at,
      })),
      stats,
    });
  }));

  router.post('/docs/:slug/snapshot', asyncRoute(async (req, res) => {
    const { slug } = req.params;
    const parsed = snapshotSchema.safeParse(req.body ?? {});
    const room = await rooms.get(slug);
    const id = await room.createSnapshotNow(parsed.success ? parsed.data.label ?? null : null);
    res.status(201).json({ version_id: id });
  }));

  router.post('/docs/:slug/restore/:versionId', asyncRoute(async (req, res) => {
    const { slug } = req.params;
    const versionId = Number.parseInt(req.params.versionId, 10);
    if (!Number.isFinite(versionId)) {
      res.status(400).json({ error: 'invalid version id' });
      return;
    }
    const room = await rooms.get(slug);
    const result = await room.restore(versionId);
    if (!result.ok) {
      res.status(404).json({ error: 'version not found' });
      return;
    }
    res.json({ restored: true, version_id: versionId, label: result.label ?? null });
  }));

  return router;
}
