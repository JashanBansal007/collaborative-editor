'use client';

import { useEffect } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';
import type * as Y from 'yjs';
import type { WebsocketProvider } from 'y-websocket';
import type { Identity } from '@/lib/identity';
import { Toolbar } from './Toolbar';

interface Props {
  doc: Y.Doc;
  provider: WebsocketProvider;
  identity: Identity;
}

export function CollaborativeEditor({ doc, provider, identity }: Props) {
  const editor = useEditor(
    {
      immediatelyRender: false,
      extensions: [
        // Yjs owns undo/redo, so the built-in history extension must be off.
        StarterKit.configure({ history: false, heading: { levels: [1, 2, 3] } }),
        Placeholder.configure({
          placeholder: 'Start typing. Open this link in another tab to edit together.',
        }),
        Collaboration.configure({ document: doc }),
        CollaborationCursor.configure({
          provider,
          user: { name: identity.name, color: identity.color },
        }),
      ],
      editorProps: {
        attributes: { class: 'editor__content', 'aria-label': 'Document body' },
      },
    },
    [doc, provider],
  );

  useEffect(() => {
    return () => {
      editor?.destroy();
    };
  }, [editor]);

  return (
    <>
      <Toolbar editor={editor} />
      <div className="editor">
        <EditorContent editor={editor} />
      </div>
    </>
  );
}
