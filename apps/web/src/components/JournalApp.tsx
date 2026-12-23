import { useEffect, useMemo, useRef, useState } from 'react';

type Mood = 'calm' | 'happy' | 'sad' | 'tired' | 'grateful' | 'anxious' | null;
type Entry = { id: number; title: string; content: string; mood: Mood; tags: string[]; pinned: boolean; createdAt: string; updatedAt: string; };
type Labels = {
  journal: string; newEntry: string; search: string; all: string; pinned: string; tags: string; stats: string;
  emptyTitle: string; emptyBody: string; emptyAction: string; noResults: string;
  delete: string; pin: string; unpin: string; save: string; saving: string; saved: string; unsaved: string;
  titlePlaceholder: string; bodyPlaceholder: string; mood: string; addTag: string; tagPlaceholder: string;
  confirmDelete: string; lastEdited: string; words: string; moods: Record<string,string>; profile: string; signOut: string;
};

const MOODS: Array<Exclude<Mood, null>> = ['calm', 'happy', 'grateful', 'tired', 'anxious', 'sad'];

function fmtDate(iso: string, locale: string) {
  try { return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)); }
  catch { return iso; }
}
function relTime(iso: string, locale: string) {
  try {
    const d = new Date(iso).getTime();
    const diff = Date.now() - d;
    const mins = Math.round(diff / 60000);
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (Math.abs(mins) < 60) return rtf.format(-mins, 'minute');
    const hrs = Math.round(mins / 60);
    if (Math.abs(hrs) < 24) return rtf.format(-hrs, 'hour');
    const days = Math.round(hrs / 24);
    return rtf.format(-days, 'day');
  } catch { return iso; }
}
function wordCount(text: string) {
  const t = text.trim();
  if (!t) return 0;
  // count CJK chars + latin words
  const cjk = (t.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = t.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  return cjk + latin;
}

function track(event: string, data?: Record<string, unknown>) {
  const w = window as unknown as { umami?: { track: (e: string, d?: Record<string, unknown>) => void } };
  w.umami?.track(event, data);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const b = await res.json(); if (b?.error) msg = b.error; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

export default function JournalApp({ locale, user, labels }: { locale: string; user: { name: string; picture: string; email: string }; labels: Labels; }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [filterTag, setFilterTag] = useState<string | null>(null);
  const [filterPinned, setFilterPinned] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [draft, setDraft] = useState<{ title: string; content: string; mood: Mood; tags: string[]; pinned: boolean } | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [notice, setNotice] = useState<string>('');
  const saveTimer = useRef<number | null>(null);
  const activeRef = useRef<number | null>(null);
  activeRef.current = activeId;

  const active = useMemo(() => entries.find(e => e.id === activeId) || null, [entries, activeId]);

  async function load(q = query, tag = filterTag, pinned = filterPinned) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (tag) params.set('tag', tag);
      params.set('limit', '100');
      const data = await api<{ items: Entry[]; total: number }>(`/api/entries?${params.toString()}`);
      let items = data.items;
      if (pinned) items = items.filter(i => i.pinned);
      setEntries(items);
      setTotal(data.total);
      if (activeRef.current && !items.find(i => i.id === activeRef.current)) {
        // keep active if exists in full list; otherwise clear
      }
    } catch (e: any) {
      setNotice(e.message || 'Error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);
  useEffect(() => {
    const t = window.setTimeout(() => { load(query, filterTag, filterPinned); }, 250);
    return () => window.clearTimeout(t);
  }, [query, filterTag, filterPinned]);

  function openEntry(entry: Entry) {
    if (dirty && activeId !== entry.id) flushSave();
    setActiveId(entry.id);
    setDraft({ title: entry.title, content: entry.content, mood: entry.mood, tags: [...entry.tags], pinned: entry.pinned });
    setDirty(false);
    setTagInput('');
  }

  async function createNew() {
    if (dirty) await flushSave();
    try {
      const entry = await api<Entry>('/api/entries', { method: 'POST', body: JSON.stringify({ title: '', content: '' }) });
      track('entry_create');
      setEntries(prev => [entry, ...prev]);
      setTotal(t => t + 1);
      openEntry(entry);
    } catch (e: any) { setNotice(e.message); }
  }

  async function patchActive(patch: Partial<{ title: string; content: string; mood: Mood; tags: string[]; pinned: boolean }>) {
    if (!activeId) return;
    setSaving(true);
    try {
      const updated = await api<Entry>(`/api/entries/${activeId}`, { method: 'PATCH', body: JSON.stringify(patch) });
      track('entry_save');
      setEntries(prev => prev.map(e => e.id === updated.id ? updated : e));
      setSavedAt(Date.now());
      setDirty(false);
    } catch (e: any) { setNotice(e.message); }
    finally { setSaving(false); }
  }

  function scheduleSave(next: { title: string; content: string; mood: Mood; tags: string[]; pinned: boolean }) {
    setDraft(next);
    setDirty(true);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { patchActive(next); }, 800);
  }

  async function flushSave() {
    if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null; }
    if (dirty && draft && activeId) await patchActive(draft);
  }

  async function removeEntry(id: number) {
    if (!confirm(labels.confirmDelete)) return;
    try {
      await api(`/api/entries/${id}`, { method: 'DELETE' });
      setEntries(prev => prev.filter(e => e.id !== id));
      setTotal(t => Math.max(0, t - 1));
      if (activeId === id) { setActiveId(null); setDraft(null); setDirty(false); }
    } catch (e: any) { setNotice(e.message); }
  }

  async function togglePin(entry: Entry) {
    try {
      const updated = await api<Entry>(`/api/entries/${entry.id}`, { method: 'PATCH', body: JSON.stringify({ pinned: !entry.pinned }) });
      setEntries(prev => prev.map(e => e.id === updated.id ? updated : e).sort((a,b) => (Number(b.pinned)-Number(a.pinned)) || (a.updatedAt < b.updatedAt ? 1 : -1)));
      if (draft && activeId === entry.id) setDraft({ ...draft, pinned: updated.pinned });
    } catch (e: any) { setNotice(e.message); }
  }

  async function signOut() {
    await fetch('/auth/logout', { method: 'POST' });
    window.location.href = '/';
  }

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const e of entries) for (const t of e.tags) s.add(t);
    return Array.from(s).sort();
  }, [entries]);

  const shown = useMemo(() => {
    let list = entries;
    if (filterPinned) list = list.filter(e => e.pinned);
    if (filterTag) list = list.filter(e => e.tags.includes(filterTag));
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter(e => e.title.toLowerCase().includes(q) || e.content.toLowerCase().includes(q));
    }
    return list;
  }, [entries, filterPinned, filterTag, query]);

  function addTag() {
    if (!draft) return;
    const t = tagInput.trim().slice(0, 40);
    if (!t || draft.tags.includes(t)) { setTagInput(''); return; }
    scheduleSave({ ...draft, tags: [...draft.tags, t] });
    setTagInput('');
  }

  const saveLabel = saving ? labels.saving : dirty ? labels.unsaved : (savedAt ? labels.saved : '');

  return (
    <div className="app-shell">
      <aside className="app-side">
        <div className="app-side-top">
          <a className="brand app-brand" href="/">
            <svg className="brand-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="12" cy="12" r="9"/>
              <path d="M8 15.5c1.8-1.3 3.2-4.6 4-7 1 2.4 2.2 5.7 4 7" strokeLinecap="round"/>
            </svg>
            <span>Moxie</span>
          </a>
          <button className="btn solid sm app-new" onClick={createNew}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            <span>{labels.newEntry}</span>
          </button>
        </div>

        <div className="app-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input className="app-search-input" placeholder={labels.search} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>

        <div className="app-nav">
          <button className={`app-nav-item ${!filterPinned && !filterTag ? 'active' : ''}`} onClick={() => { setFilterPinned(false); setFilterTag(null); }}>
            <span>{labels.all}</span>
            <span className="count">{total}</span>
          </button>
          <button className={`app-nav-item ${filterPinned ? 'active' : ''}`} onClick={() => { setFilterPinned(v => !v); setFilterTag(null); }}>
            <span>{labels.pinned}</span>
          </button>
        </div>

        {allTags.length > 0 && (
          <div className="app-tags">
            <p className="app-tags-label">{labels.tags}</p>
            <div className="app-tag-list">
              {allTags.map(tag => (
                <button key={tag} className={`tag-chip ${filterTag === tag ? 'active' : ''}`} onClick={() => setFilterTag(filterTag === tag ? null : tag)}>#{tag}</button>
              ))}
            </div>
          </div>
        )}

        <div className="app-side-foot">
          <div className="app-user">
            <div className="avatar" aria-hidden="true">{user.picture ? <img src={user.picture} alt="" /> : <span>{(user.name || 'M').slice(0,1).toUpperCase()}</span>}</div>
            <div className="app-user-meta">
              <span className="app-user-name">{user.name || user.email}</span>
              <span className="app-user-sub muted">{labels.profile}</span>
            </div>
          </div>
          <button className="icon-btn" onClick={signOut} title={labels.signOut} aria-label={labels.signOut}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>
          </button>
        </div>
      </aside>

      <section className="app-list">
        <div className="app-list-head">
          <h2>{filterPinned ? labels.pinned : filterTag ? `#${filterTag}` : labels.all}</h2>
          <span className="muted">{labels.stats.replace('{count}', String(shown.length))}</span>
        </div>
        <div className="entry-list" role="list">
          {loading && entries.length === 0 ? (
            <div className="list-empty muted">…</div>
          ) : shown.length === 0 ? (
            <div className="list-empty">
              <p className="muted">{query || filterTag ? labels.noResults.replace('{q}', query || filterTag || '') : labels.emptyTitle}</p>
            </div>
          ) : shown.map(entry => (
            <button key={entry.id} role="listitem" className={`entry-item ${activeId === entry.id ? 'active' : ''}`} onClick={() => openEntry(entry)}>
              <div className="entry-item-top">
                <span className="entry-item-title">{entry.title || labels.titlePlaceholder}</span>
                {entry.pinned && <svg className="pin-mark" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-label="pinned"><path d="m16 12 2 2v2h-5v4l-1 1-1-1v-4H6v-2l2-2V5H7V3h10v2h-1v7Z"/></svg>}
              </div>
              <p className="entry-item-snippet">{(entry.content || '').slice(0, 90) || '…'}</p>
              <div className="entry-item-meta">
                <span>{relTime(entry.updatedAt, locale)}</span>
                {entry.mood && <span className="mood-dot" data-mood={entry.mood}>{labels.moods[entry.mood]}</span>}
              </div>
            </button>
          ))}
        </div>
      </section>

      <main className="app-main">
        {!draft || !active ? (
          <div className="app-empty">
            <div className="app-empty-inner">
              <div className="empty-ornament" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </div>
              <h2>{labels.emptyTitle}</h2>
              <p className="muted">{labels.emptyBody}</p>
              <button className="btn solid" onClick={createNew}>{labels.emptyAction}</button>
            </div>
          </div>
        ) : (
          <div className="editor">
            <div className="editor-top">
              <div className="editor-top-left">
                <span className={`save-indicator ${dirty ? 'dirty' : 'ok'}`}>{saveLabel}</span>
                <span className="muted editor-date">{fmtDate(active.updatedAt, locale)}</span>
              </div>
              <div className="editor-top-actions">
                <button className={`icon-btn ${draft.pinned ? 'active-pin' : ''}`} title={draft.pinned ? labels.unpin : labels.pin} aria-label={draft.pinned ? labels.unpin : labels.pin} onClick={() => togglePin(active)}>
                  <svg viewBox="0 0 24 24" fill={draft.pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6"><path d="m16 12 2 2v2h-5v4l-1 1-1-1v-4H6v-2l2-2V5H7V3h10v2h-1v7Z"/></svg>
                </button>
                <button className="icon-btn danger" title={labels.delete} aria-label={labels.delete} onClick={() => removeEntry(active.id)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                </button>
              </div>
            </div>

            <input
              className="editor-title"
              placeholder={labels.titlePlaceholder}
              value={draft.title}
              onChange={(e) => scheduleSave({ ...draft, title: e.target.value })}
            />

            <div className="editor-meta">
              <div className="mood-row">
                <span className="meta-label">{labels.mood}</span>
                <div className="mood-pills">
                  {MOODS.map(m => (
                    <button key={m} type="button" className={`mood-pill ${draft.mood === m ? 'active' : ''}`} data-mood={m} onClick={() => scheduleSave({ ...draft, mood: draft.mood === m ? null : m })}>
                      {labels.moods[m]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="tag-row">
                <span className="meta-label">{labels.tags}</span>
                <div className="tag-pills">
                  {draft.tags.map(tag => (
                    <span key={tag} className="tag-pill">
                      #{tag}
                      <button type="button" className="tag-remove" aria-label={`remove ${tag}`} onClick={() => scheduleSave({ ...draft, tags: draft.tags.filter(t => t !== tag) })}>×</button>
                    </span>
                  ))}
                  <span className="tag-add">
                    <input className="tag-input" placeholder={labels.tagPlaceholder} value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }} />
                    <button type="button" className="tag-add-btn" onClick={addTag} aria-label={labels.addTag}>+</button>
                  </span>
                </div>
              </div>
            </div>

            <textarea
              className="editor-body"
              placeholder={labels.bodyPlaceholder}
              value={draft.content}
              onChange={(e) => scheduleSave({ ...draft, content: e.target.value })}
            />

            <div className="editor-foot">
              <span className="muted">{labels.words.replace('{count}', String(wordCount(draft.content)))}</span>
              <span className="muted">{labels.lastEdited.replace('{time}', relTime(active.updatedAt, locale))}</span>
            </div>
          </div>
        )}
        {notice && <div className="app-notice" role="status" onClick={() => setNotice('')}>{notice}</div>}
      </main>
    </div>
  );
}
