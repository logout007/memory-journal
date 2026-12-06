import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { DriveClient, FIELDS, heatmapDays, localDate, onThisDay, type Entry, type Hit } from '@memory-journal/core';
import { deriveFileKey, isCryptoError, keyIdOf } from '@memory-journal/crypto';
import { Api, type Device } from './api';
import { Backdrop } from './Backdrop';
import { Heatmap, fmtDate } from './Heatmap';
import { TypeOut } from './TypeOut';
import { createEmbedder, type Embedder } from './embedder';
import { startSignIn, takeRedirectResult, type GoogleTokens } from './google';
import { ask, loadJournal, locate, unlock, type Journal, type Located, type Stage } from './journal';
import { openVectorCache } from './vecCache';

const IDLE_MS = 15 * 60_000;

/** Wipe everything: keys, decrypted entries and tokens live only in this page's memory. */
const lockNow = () => location.replace('/');

type Phase =
  | { name: 'signed-out'; error?: string }
  | { name: 'connecting' }
  | { name: 'locked'; where: Located; error?: string }
  | { name: 'loading'; stage: Stage | null }
  | { name: 'ready'; journal: Journal }
  | { name: 'fatal'; error: string };

export function App() {
  const api = useMemo(() => new Api(), []);
  const google = useRef<GoogleTokens | null>(null);
  const embedder = useRef<Embedder | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: 'signed-out' });

  const drive = useMemo(
    () =>
      new DriveClient(async () => {
        const g = google.current;
        if (!g) throw new Error('Not signed in to Google');
        if (g.expiresAt < Date.now() + 30_000) throw new Error('Your Google session expired. Lock and sign in again.');
        return g.accessToken;
      }),
    [],
  );

  // Back from Google's sign-in page?
  useEffect(() => {
    const r = takeRedirectResult();
    if (!r) return;
    if ('error' in r) {
      setPhase({ name: 'signed-out', error: r.error });
      return;
    }
    google.current = r;
    setPhase({ name: 'connecting' });
    (async () => {
      try {
        await api.signIn(r.idToken);
        setPhase({ name: 'locked', where: await locate(drive, api.getKeyBundle) });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setPhase({ name: 'signed-out', error: msg === 'not-allowed' ? `${r.email || 'This account'} is not allowed into this journal.` : msg });
      }
    })();
  }, [api, drive]);

  // Lock after 15 idle minutes.
  useEffect(() => {
    if (phase.name === 'signed-out') return;
    let timer = setTimeout(lockNow, IDLE_MS);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(lockNow, IDLE_MS);
    };
    const evs = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    evs.forEach((e) => addEventListener(e, bump, { passive: true }));
    return () => {
      clearTimeout(timer);
      evs.forEach((e) => removeEventListener(e, bump));
    };
  }, [phase.name]);

  const onUnlock = async (where: Located, secret: string, mode: 'passphrase' | 'recovery') => {
    let dk: Uint8Array;
    try {
      dk = await unlock(where.bundle, secret, mode);
    } catch (e) {
      const code = isCryptoError(e) ? e.code : '';
      const error =
        code === 'wrong-passphrase'
          ? 'That passphrase does not open this journal.'
          : code === 'wrong-recovery-code'
            ? 'That recovery code does not open this journal.'
            : code === 'bad-recovery-code'
              ? 'That recovery code has a typo. Check each group of four.'
              : e instanceof Error
                ? e.message
                : String(e);
      setPhase({ name: 'locked', where, error });
      return;
    }
    setPhase({ name: 'loading', stage: null });
    try {
      embedder.current ??= createEmbedder();
      const cache = await openVectorCache(deriveFileKey(dk), keyIdOf(dk));
      const journal = await loadJournal(drive, where, dk, embedder.current, cache, (stage) => setPhase({ name: 'loading', stage }));
      dk.fill(0);
      setPhase({ name: 'ready', journal });
    } catch (e) {
      setPhase({ name: 'fatal', error: e instanceof Error ? e.message : String(e) });
    }
  };

  const signOut = async () => {
    await api.logout().catch(() => {});
    lockNow();
  };

  return (
    <div className={phase.name === 'ready' ? 'shell ready-phase' : 'shell'}>
      {phase.name !== 'ready' && phase.name !== 'fatal' && <Backdrop />}
      <header className="top">
        <div className="brand">
          <img className="logo" src="/logo.svg" alt="" />
          MEMORY//LOG
        </div>
        {phase.name !== 'signed-out' && phase.name !== 'connecting' && (
          <div className="top-actions">
            <button className="ghost small" onClick={lockNow} title="Wipe the key and decrypted entries from this page">
              Lock
            </button>
            <button className="ghost small" onClick={signOut}>
              Sign out
            </button>
          </div>
        )}
      </header>
      <main className={phase.name === 'ready' ? 'main wide' : 'main'}>
        {phase.name === 'signed-out' && <SignIn error={phase.error} />}
        {phase.name === 'connecting' && <Busy text="Checking your account and finding your journal on Drive…" />}
        {phase.name === 'locked' && <Unlock where={phase.where} error={phase.error} onUnlock={onUnlock} />}
        {phase.name === 'loading' && <Loading stage={phase.stage} />}
        {phase.name === 'ready' && embedder.current && <Ready journal={phase.journal} api={api} embedder={embedder.current} signOut={signOut} />}
        {phase.name === 'fatal' && (
          <section className="panel narrow">
            <h1>Something went wrong</h1>
            <p className="error">{phase.error}</p>
            <button onClick={lockNow}>Start again</button>
          </section>
        )}
      </main>
    </div>
  );
}

function SignIn({ error }: { error?: string }) {
  return (
    <section className="panel narrow hero">
      <h1>Ask your past.</h1>
      <p className="mute">
        Your journal is decrypted here in this browser with your passphrase. Only your question and a few matching snippets are sent to the
        language model, which keeps nothing.
      </p>
      {error && <p className="error">{error}</p>}
      <button className="primary" onClick={() => startSignIn()}>
        Sign in with Google
      </button>
      <p className="fine">Use the same Google account as the phone app. Two-step verification comes from your Google account.</p>
    </section>
  );
}

function Busy({ text }: { text: string }) {
  return (
    <section className="panel narrow center">
      <div className="spinner" aria-hidden />
      <p className="mute">{text}</p>
    </section>
  );
}

function Unlock({ where, error, onUnlock }: { where: Located; error?: string; onUnlock: (w: Located, s: string, m: 'passphrase' | 'recovery') => Promise<void> }) {
  const [mode, setMode] = useState<'passphrase' | 'recovery'>('passphrase');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const hasRecovery = where.bundle.slots.some((s) => s.kind === 'recovery');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!secret) return;
    setBusy(true);
    const s = secret;
    setSecret('');
    await onUnlock(where, s, mode);
    setBusy(false);
  };
  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>Unlock</h1>
      <p className="mute">{mode === 'passphrase' ? 'Your journal passphrase. It never leaves this page.' : 'The 36-character recovery code you printed.'}</p>
      <input
        className="field"
        type={mode === 'passphrase' ? 'password' : 'text'}
        autoComplete={mode === 'passphrase' ? 'current-password' : 'off'}
        autoCapitalize="off"
        spellCheck={false}
        autoFocus
        placeholder={mode === 'passphrase' ? 'Passphrase' : 'XXXX-XXXX-XXXX-…'}
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
        disabled={busy}
      />
      {error && <p className="error">{error}</p>}
      <button className="primary" type="submit" disabled={busy || !secret}>
        {busy ? 'Deriving key…' : 'Unlock'}
      </button>
      {hasRecovery && (
        <button type="button" className="link" onClick={() => setMode(mode === 'passphrase' ? 'recovery' : 'passphrase')} disabled={busy}>
          {mode === 'passphrase' ? 'Forgot it? Use the recovery code' : 'Use the passphrase instead'}
        </button>
      )}
    </form>
  );
}

function Loading({ stage }: { stage: Stage | null }) {
  let text = 'Opening your journal…';
  let pct: number | null = null;
  if (stage?.step === 'download') {
    text = `Downloading and decrypting entries (${stage.done} of ${stage.total})`;
    pct = stage.total ? stage.done / stage.total : null;
  } else if (stage?.step === 'model') {
    text = 'Fetching the search model (about 23 MB, once)';
    pct = stage.total ? stage.loaded / stage.total : null;
  } else if (stage?.step === 'index') {
    text = `Indexing entries for search (${stage.done} of ${stage.total})`;
    pct = stage.total ? stage.done / stage.total : null;
  }
  return (
    <section className="panel narrow center">
      <div className="spinner" aria-hidden />
      <p className="mute">{text}</p>
      {pct !== null && (
        <div className="bar" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${Math.round(pct * 100)}%` }} />
        </div>
      )}
    </section>
  );
}

type Tab = 'ask' | 'entries' | 'heatmap' | 'devices';

function Ready({ journal, api, embedder, signOut }: { journal: Journal; api: Api; embedder: Embedder; signOut: () => void }) {
  const [tab, setTab] = useState<Tab>('ask');
  const [open, setOpen] = useState<Entry | null>(null);
  const byId = useMemo(() => new Map(journal.entries.map((e) => [e.id, e])), [journal]);
  const openEntry = (id: string) => {
    const e = byId.get(id);
    if (!e) return;
    setOpen(e);
    setTab('entries');
  };
  const label = (t: Tab) => (t === 'entries' ? `Entries (${journal.entries.length})` : t[0]!.toUpperCase() + t.slice(1));
  return (
    <div className="ready">
      <nav className="menu" aria-label="Sections">
        <div className="menu-brand">
          <img className="logo" src="/logo.svg" alt="" />
          MEMORY//LOG
        </div>
        <div className="menu-status">VAULT OPEN · LOCAL DECRYPT</div>
        {(['ask', 'entries', 'heatmap', 'devices'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'menu-item on' : 'menu-item'} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>
            {t === 'entries' ? `ENTRIES (${journal.entries.length})` : t.toUpperCase()}
          </button>
        ))}
        <button className="menu-item lock" onClick={lockNow} title="Wipe the key and decrypted entries from this page">
          LOCK
        </button>
        <button className="menu-item" onClick={signOut}>
          SIGN OUT
        </button>
      </nav>
      <div className={tab === 'heatmap' ? 'content wide' : 'content'}>
        <nav className="tabs" role="tablist">
          {(['ask', 'entries', 'heatmap', 'devices'] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'tab on' : 'tab'} onClick={() => setTab(t)}>
              {label(t)}
            </button>
          ))}
        </nav>
        {journal.failed > 0 && <p className="warn">{journal.failed} entries could not be verified and were skipped.</p>}
        {tab === 'ask' && <Ask journal={journal} api={api} embedder={embedder} onOpen={openEntry} />}
        {tab === 'entries' && <Entries entries={journal.entries} onOpen={setOpen} />}
        {tab === 'heatmap' && (
          <section className="panel">
            <h2>Last 52 weeks</h2>
            <HeatmapView journal={journal} weeks={52} onOpen={openEntry} />
          </section>
        )}
        {tab === 'devices' && <Devices api={api} />}
        {open && <EntryModal entry={open} onClose={() => setOpen(null)} />}
      </div>
    </div>
  );
}

interface Turn {
  q: string;
  hits: Hit[];
  answer: string | null;
  error: string | null;
  pending: boolean;
}

const SUGGESTIONS = ['When did I last eat biryani?', 'Who did I meet last weekend?', 'What happened at work last week?', 'Anything I wanted to remember this month?'];

function Ask({ journal, api, embedder, onOpen }: { journal: Journal; api: Api; embedder: Embedder; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  const go = useCallback(
    async (question: string) => {
      const text = question.trim();
      if (!text) return;
      setQ('');
      setTurns((t) => [...t, { q: text, hits: [], answer: null, error: null, pending: true }]);
      const r = await ask(text, journal, embedder, api.recall).catch((e: unknown) => ({ hits: [], answer: null, error: e instanceof Error ? e.message : String(e) }));
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { q: text, ...r, pending: false } : x)));
    },
    [journal, embedder, api],
  );

  return (
    <section className="ask">
      <HeatmapView journal={journal} weeks={26} onOpen={onOpen} />
      {!turns.length && (
        <div className="empty">
          <p className="mute">Ask anything about your days. Search runs here; only the best few snippets go to the model.</p>
          <div className="chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} className="chip" onClick={() => go(s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="turns">
        {turns.map((t, i) => (
          <article key={i} className="turn">
            <p className="bubble me">{t.q}</p>
            {t.pending ? (
              <p className="bubble them mute">Searching your journal…</p>
            ) : (
              <>
                <div className="panel answer">
                  {t.answer ? <TypeOut text={t.answer} /> : t.hits.length ? 'Here is what I found in your journal:' : "I couldn't find anything about that in your journal."}
                </div>
                {t.error && <p className="error small">The model could not answer ({t.error}). The matching entries are below.</p>}
                {/* Sources only as a fallback, when the model couldn't answer. */}
                {!t.answer && t.hits.length > 0 && (
                  <ul className="sources">
                    {t.hits.slice(0, 3).map((h, j) => (
                      <li key={j}>
                        <button className="source" onClick={() => onOpen(h.entry_id)}>
                          <span className="meta">
                            {prettyDate(h.date)}
                            {h.field === 'raw' || h.field === 'entry' ? '' : ` · ${h.field}`}
                          </span>
                          <span className="snip">{h.text.length > 180 ? `${h.text.slice(0, 180).trimEnd()}…` : h.text}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {i === turns.length - 1 && <OnThisDay journal={journal} />}
              </>
            )}
          </article>
        ))}
        <div ref={end} />
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          go(q);
        }}
      >
        <div className="prompt">
          <span className="prompt-mark" aria-hidden>
            {'>'}
          </span>
          <input className="field" aria-label="Ask your journal" placeholder="When did I last…" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} autoFocus />
          {!q && <span className="cursor" aria-hidden />}
        </div>
        <button className="primary" type="submit" disabled={!q.trim()}>
          Ask
        </button>
      </form>
    </section>
  );
}

function HeatmapView({ journal, weeks, onOpen }: { journal: Journal; weeks: number; onOpen: (id: string) => void }) {
  const days = useMemo(() => heatmapDays(journal.entries, localDate(), weeks), [journal, weeks]);
  const moods = useMemo(() => new Map(journal.entries.map((e) => [e.id, e.mood_score])), [journal]);
  const counts = useMemo(() => new Map(journal.entries.map((e) => [e.id, e.checkins])), [journal]);
  return (
    <div className="heat-wrap">
      <Heatmap days={days} onOpen={onOpen} moods={moods} counts={counts} />
    </div>
  );
}

function OnThisDay({ journal }: { journal: Journal }) {
  const hit = onThisDay(journal.entries, localDate());
  if (hit) {
    return (
      <div className="panel otd">
        <div className="otd-label">ON THIS DAY · {hit.label.toUpperCase()}</div>
        <div className="meta">{fmtDate(hit.entry.date)}</div>
        <p>{hit.entry.summary || hit.entry.raw_transcript.slice(0, 200)}</p>
      </div>
    );
  }
  const first = journal.entries.reduce<string>((m, e) => (!m || e.date < m ? e.date : m), '') || localDate();
  const [y, mo, d] = first.split('-').map(Number) as [number, number, number];
  // 29 Feb has no twin next year: use 28 Feb.
  const day = mo === 2 && d === 29 ? 28 : d;
  const arrives = `${y + 1}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (arrives <= localDate()) return null; // the earliest entry is over a year old: nothing to promise
  return (
    <div className="panel otd">
      <div className="otd-label">ON THIS DAY</div>
      <p className="mute">No entry yet: your first one-year memory arrives {fmtDate(arrives)}</p>
    </div>
  );
}

function Entries({ entries, onOpen }: { entries: Entry[]; onOpen: (e: Entry) => void }) {
  const [filter, setFilter] = useState('');
  const shown = filter ? entries.filter((e) => JSON.stringify(e).toLowerCase().includes(filter.toLowerCase())) : entries;
  return (
    <section>
      <input className="field" placeholder="Filter entries" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <ul className="entries">
        {shown.map((e) => (
          <li key={e.id}>
            <button className="entry" onClick={() => onOpen(e)}>
              <span className="meta">{prettyDate(e.date)}</span>
              <span className="snip">{e.summary || e.raw_transcript.slice(0, 140) || '(empty)'}</span>
            </button>
          </li>
        ))}
        {!shown.length && <li className="mute">No entries.</li>}
      </ul>
    </section>
  );
}

function EntryModal({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal panel" role="dialog" aria-modal="true" aria-label={prettyDate(entry.date)} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{prettyDate(entry.date)}</h2>
          <button className="ghost small" onClick={onClose}>
            Close
          </button>
        </div>
        {entry.checkins > 1 && <div className="meta">{entry.checkins} check-ins</div>}
        <dl className="fields">
          {FIELDS.map((f) => {
            const v = entry[f];
            const text = Array.isArray(v) ? v.join(', ') : v;
            return text ? (
              <div key={f} className="row">
                <dt>{f}</dt>
                <dd>{text}</dd>
              </div>
            ) : null;
          })}
        </dl>
        {entry.raw_transcript && (
          <details>
            <summary>Transcript</summary>
            <pre className="transcript">{entry.raw_transcript}</pre>
          </details>
        )}
      </div>
    </div>
  );
}

function Devices({ api }: { api: Api }) {
  const [list, setList] = useState<Device[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.devices().then(setList, (e: Error) => setError(e.message));
  }, [api]);
  useEffect(() => {
    void load(); // an effect must return nothing or a cleanup function, not a promise
  }, [load]);
  const revoke = async (d: Device) => {
    if (!confirm(`Sign out "${d.name}"? It will need to sign in again.`)) return;
    try {
      await api.revokeDevice(d.id);
      if (d.current) lockNow();
      else load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section>
      <p className="mute">Lost your phone? Sign it out here; it can't reach the server again until it signs in with your Google account.</p>
      {error && <p className="error">{error}</p>}
      <ul className="entries">
        {list?.map((d) => (
          <li key={d.id} className="device">
            <div>
              <div>
                {d.name} {d.current && <span className="badge">this browser</span>}
              </div>
              <div className="meta">
                {d.kind} · last used {new Date(d.last_used_at).toLocaleString()}
              </div>
            </div>
            <button className="ghost small danger" onClick={() => revoke(d)}>
              Sign out
            </button>
          </li>
        ))}
        {list && !list.length && <li className="mute">No devices.</li>}
      </ul>
    </section>
  );
}

function prettyDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
