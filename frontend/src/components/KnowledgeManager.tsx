import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import api from '../api/client';
import { CheckCircle2, ExternalLink, File, FileText, Film, Image as ImageIcon, Music, Plus, Trash2, Upload, XCircle } from 'lucide-react';

interface KnowledgeItem {
  id: string;
  title: string;
  category: string | null;
  content: string;
  is_active: boolean;
  sort_order: number;
  kind?: string;
  file_name?: string | null;
  mime_type?: string | null;
  download_url?: string | null;
}

interface Props {
  canEdit: boolean;
}

const inputClass = 'h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const textareaClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';
const smallButton = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50';
const ghostButton = 'inline-flex h-8 shrink-0 items-center justify-center rounded-md px-2 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50';

const emptyForm = { title: '', category: '', content: '', is_active: true };

function fileBadge(item: KnowledgeItem) {
  const mime = String(item.mime_type || '');
  const ext = String(item.file_name || '').split('.').pop()?.toUpperCase() || 'FILE';
  if (mime.startsWith('image/')) return { icon: ImageIcon, label: ext, classes: 'bg-emerald-50 text-emerald-700' };
  if (mime.startsWith('video/')) return { icon: Film, label: ext, classes: 'bg-emerald-50 text-emerald-700' };
  if (mime.startsWith('audio/')) return { icon: Music, label: ext, classes: 'bg-emerald-50 text-emerald-700' };
  if (mime === 'application/pdf') return { icon: FileText, label: 'PDF', classes: 'bg-emerald-50 text-emerald-700' };
  return { icon: File, label: ext, classes: 'bg-gray-100 text-gray-700' };
}

export default function KnowledgeManager({ canEdit }: Props) {
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState('');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploading, setUploading] = useState(false);

  const load = async () => {
    try {
      const res = await api.get('/knowledge');
      setItems(Array.isArray(res.data) ? res.data : []);
      setError('');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not load the knowledge base.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const resetForm = () => {
    setForm(emptyForm);
    setEditingId(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    const payload = {
      title: form.title.trim(),
      category: form.category.trim() || undefined,
      content: form.content.trim(),
      is_active: form.is_active,
    };
    try {
      if (editingId) {
        await api.put(`/knowledge/${editingId}`, payload);
        setNotice('Knowledge item updated.');
      } else {
        await api.post('/knowledge', payload);
        setNotice('Knowledge item added. The assistant can now use it.');
      }
      resetForm();
      await load();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not save the knowledge item.');
    } finally {
      setBusy(false);
    }
  };

  const submitUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || uploading || !uploadFile) return;
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      if (uploadTitle.trim()) fd.append('title', uploadTitle.trim());
      if (uploadCategory.trim()) fd.append('category', uploadCategory.trim());
      if (uploadNotes.trim()) fd.append('content', uploadNotes.trim());
      fd.append('is_active', 'true');
      await api.post('/knowledge/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setUploadFile(null);
      setUploadTitle('');
      setUploadCategory('');
      setUploadNotes('');
      setNotice('Knowledge file added. The assistant can now reference it.');
      await load();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not upload the knowledge file.');
    } finally {
      setUploading(false);
    }
  };

  const edit = (item: KnowledgeItem) => {
    setEditingId(item.id);
    setForm({
      title: item.title || '',
      category: item.category || '',
      content: item.content || '',
      is_active: item.is_active !== false,
    });
    setNotice('');
    setError('');
  };

  const remove = async (item: KnowledgeItem) => {
    if (!canEdit || busy) return;
    if (!window.confirm(`Delete "${item.title}" from the knowledge base?`)) return;
    setBusy(true);
    setError('');
    try {
      await api.delete(`/knowledge/${item.id}`);
      if (editingId === item.id) resetForm();
      setNotice('Knowledge item deleted.');
      await load();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not delete the knowledge item.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full max-w-2xl space-y-4 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
      <div>
        <h3 className="text-base font-semibold text-gray-900">Knowledge base</h3>
        <p className="mt-0.5 text-sm text-gray-500">
          Approved facts your assistant may use — FAQs, prices notes, policies, opening hours, delivery areas.
          The assistant is told to answer only from this information and your requirements, never invent.
        </p>
      </div>

      {error && (
        <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <XCircle size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-start gap-1.5 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{notice}</span>
        </p>
      )}

      {loading ? (
        <p className="text-sm text-gray-500">Loading knowledge...</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-500">
          No knowledge items yet. Add your first one below — for example "Delivery" / "We deliver countrywide in 2-3 days…".
        </p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {items.map((item) => {
            const badge = item.kind === 'file' ? fileBadge(item) : null;
            return (
            <li key={item.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900">
                  <span className="break-words">{item.title}</span>
                  {badge && (
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.classes}`}>
                      <badge.icon size={12} className="shrink-0" /> {badge.label}
                    </span>
                  )}
                  {item.category ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{item.category}</span> : null}
                  {item.is_active === false && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Paused</span>}
                </p>
                <p className="mt-0.5 line-clamp-2 break-words text-xs text-gray-500">{item.content}</p>
                {item.kind === 'file' && (
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400">
                    <span className="max-w-full truncate">{item.file_name}</span>
                    {item.download_url && (
                      <a href={item.download_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-emerald-600 hover:underline">
                        <ExternalLink size={12} /> Open file
                      </a>
                    )}
                  </p>
                )}
              </div>
              {canEdit && item.kind !== 'file' && (
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => edit(item)} className={ghostButton}>Edit</button>
                  <button type="button" onClick={() => remove(item)} disabled={busy} aria-label={`Delete ${item.title}`} className="grid h-8 w-8 place-items-center rounded-md text-emerald-600 transition-colors hover:bg-emerald-50 disabled:opacity-50">
                    <Trash2 size={15} />
                  </button>
                </div>
              )}
              {canEdit && item.kind === 'file' && (
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => remove(item)} disabled={busy} aria-label={`Delete ${item.title}`} className="grid h-8 w-8 place-items-center rounded-md text-emerald-600 transition-colors hover:bg-emerald-50 disabled:opacity-50">
                    <Trash2 size={15} />
                  </button>
                </div>
              )}
            </li>
            );
          })}
        </ul>
      )}

      {canEdit && (
        <form onSubmit={submit} className="space-y-3 border-t border-gray-100 pt-4">
          <p className="text-sm font-medium text-gray-900">{editingId ? 'Edit knowledge item' : 'Add knowledge item'}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="kb-title" className={labelClass}>Title</label>
              <input
                id="kb-title"
                className={inputClass}
                placeholder="e.g. Delivery times"
                value={form.title}
                maxLength={150}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="kb-category" className={labelClass}>Category (optional)</label>
              <input
                id="kb-category"
                className={inputClass}
                placeholder="e.g. Delivery"
                value={form.category}
                maxLength={50}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label htmlFor="kb-content" className={labelClass}>Content</label>
            <textarea
              id="kb-content"
              className={`${textareaClass} resize-y`}
              rows={4}
              maxLength={5000}
              placeholder="Write the facts exactly as the assistant should use them..."
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 rounded border-gray-300 accent-emerald-600"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            />
            Active (assistant may use this)
          </label>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy || !form.title.trim() || !form.content.trim()} className={smallButton}>
              <Plus size={14} className="shrink-0" />
              {busy ? 'Saving...' : editingId ? 'Save changes' : 'Add to knowledge base'}
            </button>
            {editingId && (
              <button type="button" onClick={resetForm} className={ghostButton}>
                Cancel edit
              </button>
            )}
          </div>
        </form>
      )}

      {canEdit && (
        <form onSubmit={submitUpload} className="space-y-3 border-t border-gray-100 pt-4">
          <div>
            <p className="text-sm font-medium text-gray-900">Add a knowledge file</p>
            <p className="mt-0.5 text-xs text-gray-500">
              PDF, images, video, audio, Office documents and text files up to 25MB. Add a short note describing
              the file so the assistant talks about it correctly.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="kb-file-title" className={labelClass}>Title (optional)</label>
              <input
                id="kb-file-title"
                className={inputClass}
                placeholder="Defaults to the file name"
                value={uploadTitle}
                maxLength={150}
                onChange={(e) => setUploadTitle(e.target.value)}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="kb-file-category" className={labelClass}>Category (optional)</label>
              <input
                id="kb-file-category"
                className={inputClass}
                placeholder="e.g. Price list"
                value={uploadCategory}
                maxLength={50}
                onChange={(e) => setUploadCategory(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label htmlFor="kb-file-notes" className={labelClass}>What is in this file? (optional)</label>
            <textarea
              id="kb-file-notes"
              className={`${textareaClass} resize-y`}
              rows={3}
              maxLength={5000}
              placeholder="e.g. Our 2026 price list for solar kits, installation fees included..."
              value={uploadNotes}
              onChange={(e) => setUploadNotes(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="kb-file-input" className={labelClass}>File</label>
            <input
              id="kb-file-input"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.mp4,.webm,.mov,.m4v,.mp3,.wav,.ogg,.m4a,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.rtf,.md,.json,.zip"
              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              className="block w-full max-w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-emerald-700 hover:file:bg-emerald-100"
            />
            {uploadFile && (
              <p className="mt-1 break-words text-xs text-gray-500">
                {uploadFile.name} · {(uploadFile.size / 1024 / 1024).toFixed(2)} MB
              </p>
            )}
          </div>
          <button type="submit" disabled={uploading || !uploadFile} className={smallButton}>
            <Upload size={14} className="shrink-0" />
            {uploading ? 'Uploading...' : 'Upload knowledge file'}
          </button>
        </form>
      )}
    </div>
  );
}
