import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderMarkdown } from '../lib/markdown';
import type { AppExtraLabels } from '../i18n/app-extra';

type Mood = 'calm' | 'happy' | 'sad' | 'tired' | 'grateful' | 'anxious' | null;
type Entry = {
  id: number;
  title: string;
  content: string;
  mood: Mood;
  tags: string[];
  pinned: boolean;
  entryDate: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
type Stats = {
  total: number;
  pinned: number;
  thisMonth: number;
  trashed: number;
  streak: number;
  activity: Array<{ date: string; count: number }>;
};
type Labels = {
  journal: string; newEntry: string; search: string; all: string; pinned: string; tags: string; stats: string;
  emptyTitle: string; emptyBody: string; emptyAction: string; noResults: string;
  delete: string; pin: string; unpin: string; save: string; saving: string; saved: string; unsaved: string;
  titlePlaceholder: string; bodyPlaceholder: string; mood: string; addTag: string; tagPlaceholder: string;
  confirmDelete: string; lastEdited: string; words: string; moods: Record<string, string>; profile: string; signOut: string;
} & AppExtraLabels;
type Draft = { title: string; content: string; mood: Mood; tags: string[]; pinned: boolean; entryDate: string };
type Filter = { kind: 'all' | 'pinned' | 'tag' | 'trash'; tag?: string };

const MOODS: Array<Exclude<Mood, null>> = ['calm', 'happy', 'grateful', 'tired', 'anxious', 'sad'];
const PAGE_SIZE = 30;
const DRAFT_KEY = 'moxie_unsaved_draft';

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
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
  const cjk = (t.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = t.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  return cjk + latin;
}
function snippet(content: string) {
  return content.replace(/[#>*`_~\[\]()]/g, '').replace(/\s+/g, ' ').trim().slice(0, 90);
}
function track(event: string, data?: Record<string, unknown>) {
  const w = window as unknown as { umami?: { track: (e: string, d?: Record<string, unknown>) => void } };
  w.umami?.track(event, data);
}

class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  if (!res.ok) {
    let body: Record<string, unknown> = {};
    try { body = await res.json(); } catch {}
    const msg = typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`;
    throw new ApiError(msg, res.status, body);
  }
  return res.json();
}

function MiniHeatmap({ activity }: { activity: Array<{ date: string; count: number }> }) {
  const days = activity.slice(-98);
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <div className="heatmap" aria-hidden="true">
      {days.map((d) => (
        <span
          key={d.date}
          className="heatmap-cell"
          data-level={d.count === 0 ? 0 : Math.min(4, Math.ceil((d.count / max) * 4))}
          title={`${d.date}${d.count ? ` · ${d.count}` : ''}`}
        />
      ))}
    </div>
  );
}

export default function JournalApp({
  locale,
  user,
  labels,
}: {
  locale: string;
  user: { name: string; picture: string; email: string };
  labels: Labels;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [activeId, setActiveId] = useState<number | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [notice, setNotice] = useState('');

  const draftRef = useRef<Draft | null>(null);
  const dirtyRef = useRef(false);
  const revisionRef = useRef(0);
  const lastSavedRevisionRef = useRef(0);
  const lastSaveOkRef = useRef(false);
  const activeIdRef = useRef<number | null>(null);
  const isNewRef = useRef(false);
  const baseUpdatedAtRef = useRef<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  const savePromiseRef = useRef<Promise<void> | null>(null);
  const filterRef = useRef(filter);
  const queryRef = useRef(query);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  filterRef.current = filter;
  queryRef.current = query;

  const active = useMemo(() => (activeId != null ? entries.find((e) => e.id === activeId) || null : null), [entries, activeId]);

  const persistDraft = useCallback((payload: Draft | null, entryId: number | null, fresh: boolean, base: string | null) => {
    try {
      if (!payload) { localStorage.removeItem(DRAFT_KEY); return; }
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ draft: payload, entryId, isNew: fresh, baseUpdatedAt: base }));
    } catch { /* storage unavailable */ }
  }, []);

  const refreshMeta = useCallback(async () => {
    try {
      const [s, t] = await Promise.all([
        api<Stats>('/api/stats'),
        api<{ items: string[] }>('/api/tags'),
      ]);
      setStats(s);
      setTags(t.items);
    } catch { /* non-critical */ }
  }, []);

  const entriesRef = useRef<Entry[]>([]);
  entriesRef.current = entries;

  const load = useCallback(async (opts: { append?: boolean } = {}) => {
    const f = filterRef.current;
    const q = queryRef.current.trim();
    const params = new URLSearchParams();
    params.set('limit', String(PAGE_SIZE));
    if (opts.append) params.set('offset', String(entriesRef.current.length));
    let path: string;
    if (f.kind === 'trash') {
      path = `/api/trash?${params.toString()}`;
    } else {
      if (q) params.set('q', q);
      if (f.kind === 'tag' && f.tag) params.set('tag', f.tag);
      if (f.kind === 'pinned') params.set('pinned', '1');
      path = `/api/entries?${params.toString()}`;
    }
    if (opts.append) setLoadingMore(true); else setLoading(true);
    try {
      const data = await api<{ items: Entry[]; total: number }>(path);
      setEntries((prev) => (opts.append ? [...prev, ...data.items] : data.items));
      setTotal(data.total);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
    void load();
    void refreshMeta();
  }, [load, refreshMeta]);

  // Debounced reload whenever search/filter changes
  const firstLoad = useRef(true);
  useEffect(() => {
    if (firstLoad.current) { firstLoad.current = false; return; }
    const t = window.setTimeout(() => { void load(); }, 250);
    return () => window.clearTimeout(t);
  }, [query, filter, load]);

  // Restore an unsaved local draft (offline safety net)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let saved: { draft: Draft; entryId: number | null; isNew: boolean; baseUpdatedAt: string | null } | null = null;
      try {
        const raw = localStorage.getItem(DRAFT_KEY);
        if (raw) saved = JSON.parse(raw);
      } catch { saved = null; }
      if (!saved || cancelled) return;
      if (saved.isNew || saved.entryId == null) {
        draftRef.current = saved.draft;
        isNewRef.current = true;
        activeIdRef.current = null;
        baseUpdatedAtRef.current = null;
        revisionRef.current++;
        dirtyRef.current = true;
        setDraft(saved.draft);
        setIsNew(true);
        setActiveId(null);
        setDirty(true);
        setNotice(labels.draftRestored);
        return;
      }
      try {
        const entry = await api<Entry>(`/api/entries/${saved.entryId}`);
        if (cancelled) return;
        setEntries((prev) => (prev.some((e) => e.id === entry.id) ? prev : [entry, ...prev]));
        draftRef.current = saved.draft;
        isNewRef.current = false;
        activeIdRef.current = entry.id;
        baseUpdatedAtRef.current = saved.baseUpdatedAt ?? entry.updatedAt;
        revisionRef.current++;
        dirtyRef.current = true;
        setDraft(saved.draft);
        setIsNew(false);
        setActiveId(entry.id);
        setDirty(true);
        setNotice(labels.draftRestored);
      } catch {
        persistDraft(null, null, false, null);
      }
    })();
    return () => { cancelled = true; };
  }, [labels.draftRestored, persistDraft]);

  async function doSave(): Promise<void> {
    const payload = draftRef.current;
    if (!payload) return;
    const rev = revisionRef.current;
    setSaving(true);
    lastSaveOkRef.current = false;
    try {
      let entry: Entry;
      if (isNewRef.current) {
        entry = await api<Entry>('/api/entries', {
          method: 'POST',
          body: JSON.stringify({
            title: payload.title,
            content: payload.content,
            mood: payload.mood,
            tags: payload.tags,
            pinned: payload.pinned,
            entryDate: payload.entryDate,
          }),
        });
        track('entry_create');
        isNewRef.current = false;
        activeIdRef.current = entry.id;
        setActiveId(entry.id);
        setIsNew(false);
        setEntries((prev) => {
          if (prev.some((e) => e.id === entry.id)) return prev;
          return [entry, ...prev];
        });
        setTotal((t) => t + 1);
      } else {
        const id = activeIdRef.current;
        if (id == null) return;
        const body: Record<string, unknown> = {
          title: payload.title,
          content: payload.content,
          mood: payload.mood,
          tags: payload.tags,
          pinned: payload.pinned,
          entryDate: payload.entryDate,
          expectedUpdatedAt: baseUpdatedAtRef.current ?? undefined,
        };
        try {
          entry = await api<Entry>(`/api/entries/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
        } catch (err) {
          if (err instanceof ApiError && err.status === 409 && err.body.entry) {
            const serverEntry = err.body.entry as Entry;
            baseUpdatedAtRef.current = serverEntry.updatedAt;
            setNotice(labels.conflict);
            entry = await api<Entry>(`/api/entries/${id}`, {
              method: 'PATCH',
              body: JSON.stringify({ ...body, expectedUpdatedAt: serverEntry.updatedAt }),
            });
          } else {
            throw err;
          }
        }
        track('entry_save');
      }
      baseUpdatedAtRef.current = entry.updatedAt;
      lastSavedRevisionRef.current = rev;
      lastSaveOkRef.current = true;
      setEntries((prev) => prev.map((e) => (e.id === entry.id ? entry : e)));
      setSavedAt(Date.now());
      if (revisionRef.current === rev) {
        dirtyRef.current = false;
        setDirty(false);
        persistDraft(null, null, false, null);
        void refreshMeta();
      } else {
        persistDraft(draftRef.current, activeIdRef.current, false, baseUpdatedAtRef.current);
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    } finally {
      setSaving(false);
    }
  }

  async function saveNow(): Promise<void> {
    if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null; }
    if (savePromiseRef.current) { await savePromiseRef.current; return; }
    if (!dirtyRef.current || !draftRef.current) return;
    const p = doSave();
    savePromiseRef.current = p;
    try { await p; } finally { savePromiseRef.current = null; }
    if (dirtyRef.current && lastSaveOkRef.current && revisionRef.current > lastSavedRevisionRef.current) {
      await saveNow();
    }
  }

  async function flushSave(): Promise<void> {
    if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null; }
    await saveNow();
    if (dirtyRef.current && lastSaveOkRef.current) await saveNow();
  }

  function scheduleSave(next: Draft) {
    draftRef.current = next;
    revisionRef.current++;
    dirtyRef.current = true;
    setDraft(next);
    setDirty(true);
    persistDraft(next, activeIdRef.current, isNewRef.current, baseUpdatedAtRef.current);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void saveNow(); }, 800);
  }

  async function openEntry(entry: Entry) {
    if (dirtyRef.current) await flushSave();
    activeIdRef.current = entry.id;
    isNewRef.current = false;
    baseUpdatedAtRef.current = entry.updatedAt;
    revisionRef.current++;
    dirtyRef.current = false;
    const next: Draft = {
      title: entry.title,
      content: entry.content,
      mood: entry.mood,
      tags: [...entry.tags],
      pinned: entry.pinned,
      entryDate: entry.entryDate,
    };
    draftRef.current = next;
    setActiveId(entry.id);
    setIsNew(false);
    setDraft(next);
    setDirty(false);
    setPreview(false);
    setTagInput('');
    persistDraft(null, null, false, null);
  }

  async function createNew() {
    if (dirtyRef.current) await flushSave();
    if (filterRef.current.kind === 'trash') setFilter({ kind: 'all' });
    activeIdRef.current = null;
    isNewRef.current = true;
    baseUpdatedAtRef.current = null;
    revisionRef.current++;
    dirtyRef.current = false;
    const next: Draft = { title: '', content: '', mood: null, tags: [], pinned: false, entryDate: todayLocal() };
    draftRef.current = next;
    setActiveId(null);
    setIsNew(true);
    setDraft(next);
    setDirty(false);
    setPreview(false);
    setTagInput('');
    persistDraft(null, null, false, null);
  }

  async function removeEntry(id: number) {
    if (!confirm(labels.confirmDelete)) return;
    try {
      await api(`/api/entries/${id}`, { method: 'DELETE' });
      setEntries((prev) => prev.filter((e) => e.id !== id));
      setTotal((t) => Math.max(0, t - 1));
      if (activeIdRef.current === id) {
        if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null; }
        activeIdRef.current = null;
        draftRef.current = null;
        dirtyRef.current = false;
        revisionRef.current++;
        setActiveId(null);
        setDraft(null);
        setDirty(false);
        persistDraft(null, null, false, null);
      }
      void refreshMeta();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    }
  }

  async function restoreEntry(entry: Entry) {
    try {
      await api(`/api/entries/${entry.id}/restore`, { method: 'POST' });
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
      setTotal((t) => Math.max(0, t - 1));
      void refreshMeta();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    }
  }

  async function purgeEntry(entry: Entry) {
    if (!confirm(labels.confirmDeleteForever)) return;
    try {
      await api(`/api/trash/${entry.id}`, { method: 'DELETE' });
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
      setTotal((t) => Math.max(0, t - 1));
      void refreshMeta();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    }
  }

  async function emptyTrash() {
    if (!confirm(labels.confirmEmptyTrash)) return;
    try {
      await api('/api/trash', { method: 'DELETE' });
      setEntries([]);
      setTotal(0);
      void refreshMeta();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    }
  }

  async function togglePin() {
    if (!draft) return;
    if (activeIdRef.current == null || isNewRef.current) {
      scheduleSave({ ...draft, pinned: !draft.pinned });
      return;
    }
    const id = activeIdRef.current;
    try {
      const updated = await api<Entry>(`/api/entries/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !draft.pinned, expectedUpdatedAt: baseUpdatedAtRef.current ?? undefined }),
      });
      baseUpdatedAtRef.current = updated.updatedAt;
      setEntries((prev) =>
        prev
          .map((e) => (e.id === updated.id ? updated : e))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.updatedAt < b.updatedAt ? 1 : -1)),
      );
      const next = { ...draft, pinned: updated.pinned };
      draftRef.current = next;
      setDraft(next);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    }
  }

  async function exportData(format: 'json' | 'md') {
    try {
      const res = await fetch(`/api/export?format=${format}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moxie-export-${todayLocal()}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Error');
    }
  }

  async function importFile(file: File) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { entries?: unknown };
      const list = Array.isArray(parsed) ? parsed : parsed?.entries;
      if (!Array.isArray(list)) throw new Error('invalid');
      const result = await api<{ imported: number }>('/api/import', {
        method: 'POST',
        body: JSON.stringify({ entries: list }),
      });
      setNotice(labels.importDone.replace('{count}', String(result.imported)));
      await load();
      await refreshMeta();
    } catch {
      setNotice(labels.importFailed);
    }
  }

  async function signOut() {
    if (dirtyRef.current) await flushSave();
    await fetch('/auth/logout', { method: 'POST' });
    window.location.href = '/';
  }

  // Flush on tab hide and warn on unload while there are unsaved changes.
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden' && dirtyRef.current) void flushSave(); };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) { e.preventDefault(); e.returnValue = ''; }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcuts: Cmd/Ctrl+S save, Cmd/Ctrl+N new, Cmd/Ctrl+K search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') { e.preventDefault(); void flushSave(); }
      else if (key === 'n') { e.preventDefault(); void createNew(); }
      else if (key === 'k') { e.preventDefault(); searchInputRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function addTag() {
    if (!draft) return;
    const t = tagInput.trim().slice(0, 40);
    if (!t || draft.tags.includes(t)) { setTagInput(''); return; }
    scheduleSave({ ...draft, tags: [...draft.tags, t] });
    setTagInput('');
  }

  const previewHtml = useMemo(() => (preview && draft ? renderMarkdown(draft.content) : ''), [preview, draft]);
  const saveLabel = saving ? labels.saving : dirty ? labels.unsaved : savedAt ? labels.saved : '';
  const hasMore = entries.length < total;
  const isTrash = filter.kind === 'trash';

  return (
    <div className="app-shell">
      <aside className="app-side">
        <div className="app-side-top">
          <a className="brand app-brand" href="/">
            <svg className="brand-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M8 15.5c1.8-1.3 3.2-4.6 4-7 1 2.4 2.2 5.7 4 7" strokeLinecap="round" />
            </svg>
            <span>Moxie</span>
          </a>
          <button className="btn solid sm app-new" onClick={() => void createNew()}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            <span>{labels.newEntry}</span>
          </button>
        </div>

        <div className="app-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            ref={searchInputRef}
            className="app-search-input"
            placeholder={labels.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={labels.search}
          />
        </div>

        <div className="app-nav">
          <button
            className={`app-nav-item ${filter.kind === 'all' ? 'active' : ''}`}
            onClick={() => setFilter({ kind: 'all' })}
          >
            <span>{labels.all}</span>
            <span className="count">{stats?.total ?? total}</span>
          </button>
          <button
            className={`app-nav-item ${filter.kind === 'pinned' ? 'active' : ''}`}
            onClick={() => setFilter({ kind: 'pinned' })}
          >
            <span>{labels.pinned}</span>
            {stats && <span className="count">{stats.pinned}</span>}
          </button>
          <button
            className={`app-nav-item ${isTrash ? 'active' : ''}`}
            onClick={() => setFilter({ kind: 'trash' })}
          >
            <span>{labels.trash}</span>
            {stats && stats.trashed > 0 && <span className="count">{stats.trashed}</span>}
          </button>
        </div>

        {tags.length > 0 && !isTrash && (
          <div className="app-tags">
            <p className="app-tags-label">{labels.tags}</p>
            <div className="app-tag-list">
              {tags.map((tag) => (
                <button
                  key={tag}
                  className={`tag-chip ${filter.kind === 'tag' && filter.tag === tag ? 'active' : ''}`}
                  onClick={() => setFilter(filter.kind === 'tag' && filter.tag === tag ? { kind: 'all' } : { kind: 'tag', tag })}
                >
                  #{tag}
                </button>
              ))}
            </div>
          </div>
        )}

        {stats && (
          <div className="app-stats">
            <p className="app-tags-label">{labels.stats.replace('{count}', String(stats.total))}</p>
            <p className="app-stat-line">{labels.streak.replace('{count}', String(stats.streak))}</p>
            <p className="app-stat-line">{labels.thisMonth.replace('{count}', String(stats.thisMonth))}</p>
            <MiniHeatmap activity={stats.activity} />
          </div>
        )}

        <div className="app-side-tools">
          <button className="app-tool-btn" onClick={() => void exportData('json')} title={labels.exportJson}>{labels.export}</button>
          <button className="app-tool-btn" onClick={() => importInputRef.current?.click()} title={labels.import}>{labels.import}</button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importFile(file);
            }}
          />
        </div>

        <div className="app-side-foot">
          <div className="app-user">
            <div className="avatar" aria-hidden="true">
              {user.picture ? <img src={user.picture} alt="" /> : <span>{(user.name || 'M').slice(0, 1).toUpperCase()}</span>}
            </div>
            <div className="app-user-meta">
              <span className="app-user-name">{user.name || user.email}</span>
              <span className="app-user-sub muted">{labels.profile}</span>
            </div>
          </div>
          <button className="icon-btn" onClick={() => void signOut()} title={labels.signOut} aria-label={labels.signOut}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" /></svg>
          </button>
        </div>
      </aside>

      <section className="app-list">
        <div className="app-list-head">
          <h2>
            {isTrash
              ? labels.trash
              : filter.kind === 'pinned'
                ? labels.pinned
                : filter.kind === 'tag'
                  ? `#${filter.tag}`
                  : labels.all}
          </h2>
          <span className="muted">{labels.stats.replace('{count}', String(total))}</span>
        </div>
        {isTrash && total > 0 && (
          <div className="trash-actions">
            <button className="btn ghost sm" onClick={() => void emptyTrash()}>{labels.emptyTrash}</button>
          </div>
        )}
        <div className="entry-list" role="list">
          {loading && entries.length === 0 ? (
            <div className="list-empty muted">…</div>
          ) : entries.length === 0 ? (
            <div className="list-empty">
              <p className="muted">
                {isTrash
                  ? labels.trashEmpty
                  : query || filter.kind === 'tag'
                    ? labels.noResults.replace('{q}', query || filter.tag || '')
                    : labels.emptyTitle}
              </p>
            </div>
          ) : (
            entries.map((entry) => (
              <div role="listitem" key={entry.id}>
                <button
                  className={`entry-item ${activeId === entry.id ? 'active' : ''}`}
                  onClick={() => (isTrash ? undefined : void openEntry(entry))}
                  disabled={isTrash}
                >
                  <div className="entry-item-top">
                    <span className="entry-item-title">{entry.title || labels.titlePlaceholder}</span>
                    {entry.pinned && (
                      <svg className="pin-mark" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-label={labels.pinnedLabel}>
                        <path d="m16 12 2 2v2h-5v4l-1 1-1-1v-4H6v-2l2-2V5H7V3h10v2h-1v7Z" />
                      </svg>
                    )}
                  </div>
                  <p className="entry-item-snippet">{snippet(entry.content) || '…'}</p>
                  <div className="entry-item-meta">
                    <span>{entry.entryDate}</span>
                    {entry.mood && <span className="mood-dot" data-mood={entry.mood}>{labels.moods[entry.mood]}</span>}
                    {!isTrash && <span>{relTime(entry.updatedAt, locale)}</span>}
                  </div>
                </button>
                {isTrash && (
                  <div className="trash-row-actions">
                    <button className="app-tool-btn" onClick={() => void restoreEntry(entry)}>{labels.restore}</button>
                    <button className="app-tool-btn danger" onClick={() => void purgeEntry(entry)}>{labels.deleteForever}</button>
                  </div>
                )}
              </div>
            ))
          )}
          {hasMore && !loading && (
            <button className="load-more" onClick={() => void load({ append: true })} disabled={loadingMore}>
              {loadingMore ? '…' : labels.loadMore}
            </button>
          )}
        </div>
      </section>

      <main className="app-main">
        {!draft ? (
          <div className="app-empty">
            <div className="app-empty-inner">
              <div className="empty-ornament" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
              </div>
              <h2>{labels.emptyTitle}</h2>
              <p className="muted">{labels.emptyBody}</p>
              <button className="btn solid" onClick={() => void createNew()}>{labels.emptyAction}</button>
              <p className="muted app-shortcuts">{labels.shortcuts}</p>
            </div>
          </div>
        ) : (
          <div className="editor">
            <div className="editor-top">
              <div className="editor-top-left">
                <span className={`save-indicator ${dirty ? 'dirty' : 'ok'}`}>{saveLabel}</span>
                {active && <span className="muted editor-date">{fmtDate(active.updatedAt, locale)}</span>}
              </div>
              <div className="editor-top-actions">
                <button
                  className="app-tool-btn"
                  onClick={() => setPreview((v) => !v)}
                  aria-pressed={preview}
                >
                  {preview ? labels.edit : labels.preview}
                </button>
                <button
                  className={`icon-btn ${draft.pinned ? 'active-pin' : ''}`}
                  title={draft.pinned ? labels.unpin : labels.pin}
                  aria-label={draft.pinned ? labels.unpin : labels.pin}
                  onClick={() => void togglePin()}
                >
                  <svg viewBox="0 0 24 24" fill={draft.pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6"><path d="m16 12 2 2v2h-5v4l-1 1-1-1v-4H6v-2l2-2V5H7V3h10v2h-1v7Z" /></svg>
                </button>
                {!isNew && activeId != null && (
                  <button className="icon-btn danger" title={labels.delete} aria-label={labels.delete} onClick={() => void removeEntry(activeId)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></svg>
                  </button>
                )}
              </div>
            </div>

            <input
              className="editor-title"
              placeholder={labels.titlePlaceholder}
              aria-label={labels.editorTitleLabel}
              value={draft.title}
              onChange={(e) => scheduleSave({ ...draft, title: e.target.value })}
            />

            <div className="editor-meta">
              <div className="mood-row">
                <span className="meta-label">{labels.entryDate}</span>
                <input
                  type="date"
                  className="date-input"
                  aria-label={labels.entryDate}
                  value={draft.entryDate}
                  onChange={(e) => {
                    if (e.target.value) scheduleSave({ ...draft, entryDate: e.target.value });
                  }}
                />
              </div>
              <div className="mood-row">
                <span className="meta-label">{labels.mood}</span>
                <div className="mood-pills">
                  {MOODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`mood-pill ${draft.mood === m ? 'active' : ''}`}
                      data-mood={m}
                      onClick={() => scheduleSave({ ...draft, mood: draft.mood === m ? null : m })}
                    >
                      {labels.moods[m]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="tag-row">
                <span className="meta-label">{labels.tags}</span>
                <div className="tag-pills">
                  {draft.tags.map((tag) => (
                    <span key={tag} className="tag-pill">
                      #{tag}
                      <button
                        type="button"
                        className="tag-remove"
                        aria-label={labels.removeTag.replace('{tag}', tag)}
                        onClick={() => scheduleSave({ ...draft, tags: draft.tags.filter((t) => t !== tag) })}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <span className="tag-add">
                    <input
                      className="tag-input"
                      placeholder={labels.tagPlaceholder}
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
                    />
                    <button type="button" className="tag-add-btn" onClick={addTag} aria-label={labels.addTag}>+</button>
                  </span>
                </div>
              </div>
            </div>

            {preview ? (
              <div className="editor-body editor-preview markdown" dangerouslySetInnerHTML={{ __html: previewHtml }} />
            ) : (
              <textarea
                className="editor-body"
                placeholder={labels.bodyPlaceholder}
                aria-label={labels.editorBodyLabel}
                value={draft.content}
                onChange={(e) => scheduleSave({ ...draft, content: e.target.value })}
              />
            )}

            <div className="editor-foot">
              <span className="muted">{labels.words.replace('{count}', String(wordCount(draft.content)))}</span>
              <span className="muted">
                {active ? labels.lastEdited.replace('{time}', relTime(active.updatedAt, locale)) : ''}
              </span>
            </div>
          </div>
        )}
        {notice && (
          <div className="app-notice" role="status" onClick={() => setNotice('')}>
            {notice}
          </div>
        )}
      </main>
    </div>
  );
}

