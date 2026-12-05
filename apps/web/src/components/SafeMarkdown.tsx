// Renders the small markdown subset the copilot uses (paragraphs, bullet/numbered lists, **bold**, *italic*,
// `code`) as React elements. Nothing is parsed as HTML: model output is untrusted (frontend.md: never
// dangerouslySetInnerHTML), so `<script>` or `<img onerror>` in an answer show up as plain text.
import type { ReactNode } from 'react';

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;

function inline(text: string, key: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const k = `${key}-${i}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
      return <strong key={k}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
      return (
        <code key={k} className="rounded bg-canvas px-1 font-mono text-[0.9em]">
          {part.slice(1, -1)}
        </code>
      );
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={k}>{part.slice(1, -1)}</em>;
    return part;
  });
}

export function SafeMarkdown({ text }: { text: string }) {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n{2,}/);
  return (
    <div className="grid gap-2 text-sm leading-relaxed">
      {blocks.map((block, b) => {
        const lines = block.split('\n');
        const bullets = lines.every((l) => /^\s*[-*]\s+/.test(l));
        const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        if (bullets || numbered) {
          const items = lines.map((l, i) => (
            <li key={i}>{inline(l.replace(/^\s*([-*]|\d+[.)])\s+/, ''), `${b}-${i}`)}</li>
          ));
          return numbered ? (
            <ol key={b} className="list-decimal pl-5">
              {items}
            </ol>
          ) : (
            <ul key={b} className="list-disc pl-5">
              {items}
            </ul>
          );
        }
        const heading = /^#{1,6}\s+/.test(block);
        const body = lines.map((l, i) => (
          <span key={i}>
            {i > 0 && <br />}
            {inline(l.replace(/^#{1,6}\s+/, ''), `${b}-${i}`)}
          </span>
        ));
        return heading ? (
          <p key={b} className="font-semibold">
            {body}
          </p>
        ) : (
          <p key={b}>{body}</p>
        );
      })}
    </div>
  );
}
