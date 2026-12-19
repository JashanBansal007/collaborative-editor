'use client';

import { useEffect, useMemo, useState } from 'react';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { wsBase } from './config';
import type { Identity } from './identity';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface Peer {
  clientId: number;
  name: string;
  color: string;
  isSelf: boolean;
}

export interface Session {
  doc: Y.Doc;
  provider: WebsocketProvider;
}

/** Server close code that means "your document was replaced, rebuild from me". */
const CLOSE_DOCUMENT_RESET = 4001;

function readPeers(provider: WebsocketProvider, selfId: number): Peer[] {
  const peers: Peer[] = [];
  provider.awareness.getStates().forEach((state, clientId) => {
    const user = (state as { user?: { name?: string; color?: string } }).user;
    if (!user?.name) return;
    peers.push({
      clientId,
      name: user.name,
      color: user.color ?? '#666',
      isSelf: clientId === selfId,
    });
  });
  return peers.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.name.localeCompare(b.name));
}

/**
 * Owns the Y.Doc and the websocket for one document.
 *
 * The provider reconnects with exponential backoff on its own; on reconnect the
 * Yjs sync protocol exchanges state vectors, so edits made while offline are
 * merged rather than overwritten. `epoch` forces a clean rebuild after the server
 * tells us the document was replaced (version restore).
 */
export function useCollaboration(slug: string | null, identity: Identity) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [peers, setPeers] = useState<Peer[]>([]);
  const [epoch, setEpoch] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) {
      setSession(null);
      return;
    }

    const doc = new Y.Doc();
    const provider = new WebsocketProvider(wsBase(), slug, doc, {
      connect: true,
      maxBackoffTime: 8000,
    });
    let disposed = false;
    setSession({ doc, provider });
    setStatus('connecting');
    setPeers([]);

    const syncPeers = () => {
      if (!disposed) setPeers(readPeers(provider, doc.clientID));
    };
    const onStatus = (event: { status: ConnectionStatus }) => {
      if (!disposed) setStatus(event.status);
    };
    const onClose = (event: CloseEvent | null) => {
      if (event?.code === CLOSE_DOCUMENT_RESET) {
        setNotice('This document was restored to an earlier version, reloading your copy.');
        setEpoch((value) => value + 1);
      }
    };

    provider.on('status', onStatus);
    provider.on('connection-close', onClose);
    provider.awareness.on('change', syncPeers);
    provider.awareness.setLocalStateField('user', { name: identity.name, color: identity.color });
    syncPeers();

    return () => {
      disposed = true;
      provider.off('status', onStatus);
      provider.off('connection-close', onClose);
      provider.awareness.off('change', syncPeers);
      provider.destroy();
      doc.destroy();
    };
  }, [slug, identity, epoch]);

  const reconnect = useMemo(
    () => () => {
      session?.provider.connect();
    },
    [session],
  );

  return { session, status, peers, epoch, notice, reconnect };
}
