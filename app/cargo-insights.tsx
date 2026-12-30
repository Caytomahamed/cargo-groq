'use client';
import { useEffect, useRef, useState } from 'react';
import AssistantMarkdown from './assistant-markdown';

type Records = { customers: any[]; drivers: any[]; shipments: any[]; locations: any[] };
type Turn = { question: string; answer: string; toolsUsed?: string[] };
const prompts = ['Best driver and why?', 'Top customers by kg',
  'Show the warehouse summary', 'Show unpaid or waiting shipments'];

function CopyAnswer({ answer }: { answer: string }) {
  const [label,setLabel] = useState('Copy');
  async function copy() {
    try { await navigator.clipboard.writeText(answer); setLabel('Copied'); }
    catch { setLabel('Copy unavailable'); }
  }
  return <button type="button" className="secondary compact assistant-copy" onClick={() => void copy()}>{label}</button>;
}

export default function CargoInsights({ records }: { records: Records | null }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = history.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns,loading]);

  async function ask(question: string) {
    if (!records || !question.trim() || loading) return;
    setInput('');
    setLoading(true);
    let answer: string;
    let toolsUsed: string[] = [];
    try {
      const response = await fetch('/api/staff-assistant', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: question.trim() }),
      });
      const result = await response.json();
      answer = response.ok ? result.answer : (result.error ?? 'The assistant is unavailable. Please try again.');
      if (response.ok && Array.isArray(result.toolsUsed)) toolsUsed = result.toolsUsed;
    } catch {
      answer = 'The assistant could not connect. Please try again.';
    } finally {
      setLoading(false);
    }
    setTurns(t => [...t, { question: question.trim(), answer, toolsUsed }]);
  }

  return <section className="insights-chat">
    <div className="view-heading"><div><p className="eyebrow">Staff workspace</p>
      <h1>Cargo assistant</h1><p className="muted">Read-only answers from your cargo records.</p></div>
      <button className="secondary" disabled={loading} onClick={() => setTurns([])}>New chat</button>
    </div>
    <small className="muted">Questions and requested record summaries are sent to Groq. Contact details and handover codes are excluded.</small>
    <div className="insights-history" ref={history} aria-live="polite">{!turns.length && <><h2>What would you like to know?</h2><div className="quick-links assistant-prompts">
      {prompts.map(q =>
        <button className="secondary" key={q} disabled={loading} onClick={() => ask(q)}>{q}</button>)}
    </div></>}
      {turns.map((t, i) => <div key={i} className="insights-turn">
        <p className="insights-question">{t.question}</p>
        <article className="insights-answer"><AssistantMarkdown text={t.answer} />
          <footer className="assistant-card-footer">
            <div className="assistant-badges">{!!t.toolsUsed?.length && <><small>Records used</small>
              {t.toolsUsed.map(tool => <span key={tool}>{tool}</span>)}</>}</div>
            <CopyAnswer answer={t.answer} />
          </footer>
        </article>
      </div>)}
      {loading && <div className="assistant-skeleton" role="status" aria-label="Checking cargo records">
        <span /><span /><span /><span className="sr-only">Checking cargo records…</span>
      </div>}
    </div>
    <form className="insights-input" onSubmit={e => { e.preventDefault(); void ask(input); }}>
      <input value={input} maxLength={3000} onChange={e => setInput(e.target.value)} placeholder="Ask about cargo in Somali or English…" aria-label="Ask about cargo" />
      <button disabled={loading || !records || !input.trim()}>Send</button>
    </form>
  </section>;
}
