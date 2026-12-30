import type { ReactNode } from 'react';

// Render the small Markdown subset used by the assistant as React elements.
// HTML is displayed as text.
function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /\\([\\*_|#\[\]<>])|\*\*(.+?)\*\*/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index!;
    if (index > last) parts.push(text.slice(last,index));
    parts.push(match[1] ?? <strong key={index}>{match[2]}</strong>);
    last = index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
function cells(line: string) {
  return line.trim().replace(/^\|/,'').replace(/\|$/,'').split(/(?<!\\)\|/).map(s => s.trim());
}
export default function AssistantMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\\n/g,'\n').replace(/\r/g,'').split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i].trim(), key = i;
    if (!line) { i++; continue; }
    if (line.startsWith('|') && i+1 < lines.length && /^\|?[\s:|-]+\|?$/.test(lines[i+1].trim())) {
      const headers = cells(line); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]));
      blocks.push(<div className="assistant-table-wrap" key={key}><table><thead><tr>{headers.map((c,n) =>
        <th key={n}>{inline(c)}</th>)}</tr></thead><tbody>{rows.map((row,r) => <tr key={r}>{headers.map((_,c) =>
        <td key={c}>{inline(row[c] ?? '')}</td>)}</tr>)}</tbody></table></div>); continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      blocks.push(heading[1].length <= 2 ? <h2 key={key}>{inline(heading[2])}</h2> : <h3 key={key}>{inline(heading[2])}</h3>);
      i++; continue;
    }
    if (/^[-*] /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*] /.test(lines[i].trim())) items.push(lines[i++].trim().slice(2));
      blocks.push(<ul key={key}>{items.map((item,n) => <li key={n}>{inline(item)}</li>)}</ul>); continue;
    }
    const paragraph = [line]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|[-*] |\|)/.test(lines[i].trim())) paragraph.push(lines[i++].trim());
    blocks.push(<p key={key}>{inline(paragraph.join(' '))}</p>);
  }
  return <div className="assistant-markdown">{blocks}</div>;
}
