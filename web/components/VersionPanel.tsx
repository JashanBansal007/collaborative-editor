'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, type DocumentDetail } from '@/lib/api';

function formatTime(value: string): string {
  const date = new Date(value);
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function VersionPanel({ slug, refreshKey }: { slug: string; refreshKey: number }) {
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDetail(await api.getDocument(slug));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not load versions');
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const snapshot = async () => {
    setBusy(true);
    try {
      await api.snapshot(slug, 'manual snapshot');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'snapshot failed');
    } finally {
      setBusy(false);
    }
  };

  const restore = async (versionId: number) => {
    setBusy(true);
    try {
      await api.restore(slug, versionId);
      // The server closes our socket with a reset code and the client rebuilds.
    } catch (err) {
      setError(err instanceof Error ? err.message : 'restore failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2 className="panel__title">
        Versions <span className="panel__count">{detail?.versions.length ?? 0}</span>
      </h2>
      <button type="button" className="button button--wide" onClick={snapshot} disabled={busy}>
        Snapshot now
      </button>
      {error ? <p className="panel__error">{error}</p> : null}
      <ol className="versions">
        {detail?.versions.map((version) => (
          <li key={version.id} className="versions__item">
            <div>
              <span className="versions__label">
                {version.label ?? `v${version.id}`}
              </span>
              <span className="versions__meta">
                {formatTime(version.created_at)} · {(version.byte_size / 1024).toFixed(1)} KB
              </span>
            </div>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => restore(version.id)}
              disabled={busy}
            >
              Restore
            </button>
          </li>
        ))}
        {detail && detail.versions.length === 0 ? (
          <li className="versions__empty">No snapshots yet. Take one before a big edit.</li>
        ) : null}
      </ol>
      {detail ? (
        <p className="panel__hint">
          {detail.stats.updates} updates in the log, {detail.stats.snapshots} snapshots stored.
        </p>
      ) : null}
    </section>
  );
}
