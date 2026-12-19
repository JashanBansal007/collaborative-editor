'use client';

import type { Editor } from '@tiptap/react';

interface ToolbarProps {
  editor: Editor | null;
}

interface Button {
  label: string;
  title: string;
  isActive: () => boolean;
  run: () => void;
}

export function Toolbar({ editor }: ToolbarProps) {
  if (!editor) return <div className="toolbar toolbar--empty" />;

  const buttons: Button[] = [
    {
      label: 'H1',
      title: 'Heading 1',
      isActive: () => editor.isActive('heading', { level: 1 }),
      run: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      label: 'H2',
      title: 'Heading 2',
      isActive: () => editor.isActive('heading', { level: 2 }),
      run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      label: 'B',
      title: 'Bold',
      isActive: () => editor.isActive('bold'),
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      label: 'I',
      title: 'Italic',
      isActive: () => editor.isActive('italic'),
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: '•',
      title: 'Bullet list',
      isActive: () => editor.isActive('bulletList'),
      run: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: '1.',
      title: 'Numbered list',
      isActive: () => editor.isActive('orderedList'),
      run: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      label: '”',
      title: 'Quote',
      isActive: () => editor.isActive('blockquote'),
      run: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      label: '⌫',
      title: 'Undo',
      isActive: () => false,
      run: () => editor.chain().focus().undo().run(),
    },
  ];

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      {buttons.map((button) => (
        <button
          key={button.label}
          type="button"
          title={button.title}
          aria-label={button.title}
          aria-pressed={button.isActive()}
          className={button.isActive() ? 'toolbar__button is-active' : 'toolbar__button'}
          onClick={button.run}
        >
          {button.label}
        </button>
      ))}
    </div>
  );
}
