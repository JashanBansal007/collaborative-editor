import { apiBase } from './config';

export interface DocumentSummary {
  slug: string;
  title: string;
  updated_at: string;
}

export interface Version {
  id: number;
  seq: number;
  label: string | null;
  byte_size: number;
  created_at: string;
}

export interface DocumentDetail {
  document: { slug: string; title: string; updated_at: string };
  versions: Version[];
  stats: { updates: number; snapshots: number; bytes: number };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`${response.status} ${body.slice(0, 200)}`);
  }
  return (await response.json()) as T;
}

export const api = {
  listDocuments: () => request<{ documents: DocumentSummary[] }>('/api/docs'),
  createDocument: (title: string) =>
    request<{ document: DocumentSummary }>('/api/docs', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  getDocument: (slug: string) => request<DocumentDetail>(`/api/docs/${slug}`),
  snapshot: (slug: string, label?: string) =>
    request<{ version_id: number }>(`/api/docs/${slug}/snapshot`, {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  restore: (slug: string, versionId: number) =>
    request<{ restored: boolean }>(`/api/docs/${slug}/restore/${versionId}`, { method: 'POST' }),
};
