'use client';

import type { Peer } from '@/lib/useCollaboration';

export function Presence({ peers }: { peers: Peer[] }) {
  const others = peers.filter((peer) => !peer.isSelf);
  return (
    <section className="panel">
      <h2 className="panel__title">
        In this room <span className="panel__count">{peers.length}</span>
      </h2>
      <ul className="peers">
        {peers.map((peer) => (
          <li key={peer.clientId} className="peers__item">
            <span className="peers__dot" style={{ background: peer.color }} aria-hidden />
            <span className="peers__name">
              {peer.name}
              {peer.isSelf ? ' (you)' : ''}
            </span>
          </li>
        ))}
      </ul>
      <p className="panel__hint">
        {others.length === 0
          ? 'Open this link in a second tab to see live editing and cursors.'
          : `${others.length} other ${others.length === 1 ? 'person is' : 'people are'} typing right now.`}
      </p>
    </section>
  );
}
