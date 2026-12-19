export interface Identity {
  name: string;
  color: string;
}

const COLORS = [
  '#2f6f4f',
  '#a34a2a',
  '#2b5d8a',
  '#8a4a8a',
  '#8a6d1f',
  '#3f7a7a',
  '#8a2f4a',
  '#4a5a8a',
];

const ADJECTIVES = ['Swift', 'Quiet', 'Amber', 'Clever', 'Bright', 'Steady', 'Bold', 'Kind'];
const NOUNS = ['Otter', 'Falcon', 'Cedar', 'Comet', 'Heron', 'Maple', 'Ember', 'Lynx'];

/**
 * Identity is per browser tab, not per browser: two tabs are two people, which
 * is exactly what you want when demonstrating collaboration on one machine.
 */
export function getIdentity(): Identity {
  if (typeof window === 'undefined') return { name: 'Reader', color: COLORS[0] };
  const stored = window.sessionStorage.getItem('collab-identity');
  if (stored) {
    try {
      return JSON.parse(stored) as Identity;
    } catch {
      // fall through and mint a new one
    }
  }
  const name = `${ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)]} ${
    NOUNS[Math.floor(Math.random() * NOUNS.length)]
  }`;
  const identity: Identity = { name, color: COLORS[Math.floor(Math.random() * COLORS.length)] };
  window.sessionStorage.setItem('collab-identity', JSON.stringify(identity));
  return identity;
}
