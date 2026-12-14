import type { Nodes, Paragraph, PhrasingContent, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { frontmatterFromMarkdown } from 'mdast-util-frontmatter';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { frontmatter } from 'micromark-extension-frontmatter';
import { gfm } from 'micromark-extension-gfm';
import type { BlockKind, SourceBlock, SourceDocument } from '../reading/types';
import { labelText } from './text';

const stripTags = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<[^>]*>/g, ' ');

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The words in inline content, without formatting or link addresses. Footnote markers stay, for `labelText`. */
function inlineText(nodes: readonly PhrasingContent[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.value;
        case 'inlineCode':
          return node.value;
        case 'break':
          return '\n';
        case 'html':
          return /^<br\b/i.test(node.value) ? '\n' : '';
        case 'footnoteReference':
          return `[^${node.identifier}]`;
        case 'linkReference':
          // "[1]" with "[1]: https://…" elsewhere is a numbered source, not a link on the word "1".
          return /^\d{1,3}$/.test(node.identifier) && node.referenceType === 'shortcut'
            ? `[${node.identifier}]`
            : inlineText(node.children);
        case 'image':
        case 'imageReference':
          return '';
        default:
          return 'children' in node ? inlineText(node.children) : '';
      }
    })
    .join('');
}

/** The descriptions of a paragraph's images, if it has nothing else in it. */
function imageCaptions(paragraph: Paragraph): string[] | undefined {
  const content = paragraph.children.filter((c) => !(c.type === 'text' && !c.value.trim()) && c.type !== 'break');
  const images = content.filter((c) => c.type === 'image' || c.type === 'imageReference');
  if (!images.length || images.length < content.length) return undefined;
  return images.map((i) => i.alt ?? '').filter(Boolean);
}

/** All the text inside a block, as one line. */
function blockText(node: Nodes): string {
  if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') return oneLine(inlineText(node.children));
  if (node.type === 'code') return oneLine(node.value);
  return 'children' in node ? node.children.map(blockText).filter(Boolean).join(' ') : '';
}

/** Markdown, with tables, footnotes and front matter: the words of the document, without its formatting. */
export function extractMarkdown(fileName: string, content: string): SourceDocument {
  const tree = fromMarkdown(content, {
    extensions: [gfm(), frontmatter(['yaml', 'toml'])],
    mdastExtensions: [gfmFromMarkdown(), frontmatterFromMarkdown(['yaml', 'toml'])],
  });

  let title: string | undefined;
  const blocks: SourceBlock[] = [];
  const push = (block: Omit<SourceBlock, 'id'>) => {
    if (block.text) blocks.push({ id: `b${blocks.length + 1}`, ...block });
  };

  const visit = (node: RootContent, kind: BlockKind) => {
    switch (node.type) {
      case 'yaml': {
        const line = /^title:[ \t]*(.+)$/m.exec(node.value);
        if (line) title = line[1]!.trim().replace(/^(["'])(.*)\1$/, '$2');
        break;
      }
      case 'heading': {
        const text = oneLine(inlineText(node.children));
        title ??= text || undefined;
        push({ kind: 'heading', text });
        break;
      }
      case 'paragraph': {
        const captions = imageCaptions(node);
        if (captions) for (const text of captions) push({ kind: 'caption', text });
        else push(labelText(kind, blockText(node)));
        break;
      }
      case 'blockquote':
        for (const child of node.children) visit(child, 'quote');
        break;
      case 'list':
        node.children.forEach((item, i) => {
          const before = blocks.length;
          for (const child of item.children) visit(child, 'list-item');
          const first = blocks[before];
          // The number is part of what's written; a bullet isn't.
          if (node.ordered && first?.kind === 'list-item') first.text = `${(node.start ?? 1) + i}. ${first.text}`;
        });
        break;
      case 'table':
        for (const row of node.children) push(labelText('unknown', row.children.map(blockText).filter(Boolean).join(', ')));
        break;
      case 'code':
        push({ kind: 'unknown', text: blockText(node) });
        break;
      case 'html':
        push({ kind, text: oneLine(stripTags(node.value)) });
        break;
      case 'footnoteDefinition':
        push({ kind: 'footnote', text: blockText(node), footnoteId: node.identifier });
        break;
      // Front matter in TOML, link addresses and dividers have nothing to read.
    }
  };
  for (const node of tree.children) visit(node, 'paragraph');

  return { fileName, title, blocks };
}
