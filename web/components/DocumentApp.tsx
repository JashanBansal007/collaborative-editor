'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type DocumentSummary } from '@/lib/api';
import { getIdentity } from '@/lib/identity';
import { useCollaboration } from '@/lib/useCollaboration';
import { CollaborativeEditor } from './CollaborativeEditor';
import { Presence } from './Presence';
import { VersionPanel } from './VersionPanel';

function slugFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('doc');
}

export function DocumentApp() {
  const identity = useMemo(getIdentity, []);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [title, setTitle] = useState('Untitled document');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const { session, status, peers, epoch, notice } = useCollaboration(slug, identity);

  const loadDocuments = useCallback(async () => {
    try {
      const result = await api.listDocuments();
      setDocuments(result.documents);
      return result.documents;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not load documents');
      return [];
    }
  }, []);

  useEffect(() => {
    const fromUrl = slugFromLocation();
    void loadDocuments().then((docs) => {
      if (fromUrl) {
        setSlug(fromUrl);
        const match = docs.find((doc) => doc.slug === fromUrl);
        if (match) setTitle(match.title);
      }
    });
  }, [loadDocuments]);

  useEffect(() => {
    if (!slug) return;
    api
      .getDocument(slug)
      .then((detail) => setTitle(detail.document.title))
      .catch(() => undefined);
  }, [slug]);

  const select = (nextSlug: string, nextTitle: string) => {
    setSlug(nextSlug);
    setTitle(nextTitle);
    window.history.replaceState(null, '', `?doc=${nextSlug}`);
    setRefreshKey((value) => value + 1);
  };

  const createDocument = async () => {
    const name = window.prompt('Document name', 'New document');
    if (!name) return;
    try {
      const created = await api.createDocument(name);
      await loadDocuments();
      select(created.document.slug, created.document.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not create document');
    }
  };

  const copyLink = async () => {
    if (!slug) return;
    await navigator.clipboard.writeText(`${window.location.origin}/?doc=${slug}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__brand">
          <span className="topbar__mark" aria-hidden />
          <span>Ledger</span>
        </div>
        <div className="topbar__doc">{slug ? title : 'Pick a document'}</div>
        <div className="topbar__actions">
          {slug ? (
            <button type="button" className="button" onClick={copyLink}>
              {copied ? 'Link copied' : 'Copy share link'}
            </button>
          ) : null}
          <span className={`status status--${status}`} title={`WebSocket ${status}`}>
            <span className="status__dot" aria-hidden />
            {status === 'connected' ? 'Live' : status === 'connecting' ? 'Connecting' : 'Offline'}
          </span>
        </div>
      </header>

      {notice ? <div className="banner">{notice}</div> : null}
      {error ? (
        <div className="banner banner--error">
          {error}
          <button type="button" className="button button--ghost" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar__header">
            <h1 className="sidebar__title">Documents</h1>
            <button type="button" className="button button--small" onClick={createDocument}>
              New
            </button>
          </div>
          <ul className="doclist">
            {documents.map((doc) => (
              <li key={doc.slug}>
                <button
                  type="button"
                  className={doc.slug === slug ? 'doclist__item is-active' : 'doclist__item'}
                  onClick={() => select(doc.slug, doc.title)}
                >
                  <span className="doclist__name">{doc.title}</span>
                  <span className="doclist__slug">{doc.slug}</span>
                </button>
              </li>
            ))}
            {documents.length === 0 ? (
              <li className="doclist__empty">No documents yet. Create one to start.</li>
            ) : null}
          </ul>
        </aside>

        <main className="main">
          {slug && session ? (
            <CollaborativeEditor
              key={`${slug}:${epoch}`}
              doc={session.doc}
              provider={session.provider}
              identity={identity}
            />
          ) : (
            <div className="empty">
              <h2>Two people, one document</h2>
              <p>
                Pick a document on the left, or create one. Open the same link in a second tab and
                both cursors appear: the document syncs over a websocket and is stored in Postgres
                as an append-only log of edits.
              </p>
              <button type="button" className="button button--primary" onClick={createDocument}>
                Create a document
              </button>
            </div>
          )}
        </main>

        <aside className="rail">
          <Presence peers={peers} />
          {slug ? <VersionPanel slug={slug} refreshKey={refreshKey} /> : null}
        </aside>
      </div>
    </div>
  );
}
