import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import api from '../api/client';
import { CheckCircle2, Plus, Trash2, XCircle } from 'lucide-react';

interface KnowledgeItem {
  id: string;
  title: string;
  category: string | null;
  content: string;
  is_active: boolean;
  sort_order: number;
}

interface Props {
  canEdit: boolean;
}

const inputClass = 'h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const textareaClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';
const smallButton = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-green-600 px-3 text-xs font-medium text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50';
const ghostButton = 'inline-flex h-8 shrink-0 items-center justify-center rounded-md px-2 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50';

const emptyForm = { title: '', category: '', content: '', is_active: true };

export default function KnowledgeManager({ canEdit }: Props) {
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);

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
        <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          <XCircle size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-start gap-1.5 rounded-lg bg-green-50 p-3 text-sm text-green-700">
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
          {items.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium text-gray-900">
                  {item.title}
                  {item.category ? <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{item.category}</span> : null}
                  {item.is_active === false && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">Paused</span>}
                </p>
                <p className="mt-0.5 line-clamp-2 break-words text-xs text-gray-500">{item.content}</p>
              </div>
              {canEdit && (
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => edit(item)} className={ghostButton}>Edit</button>
                  <button type="button" onClick={() => remove(item)} disabled={busy} aria-label={`Delete ${item.title}`} className="grid h-8 w-8 place-items-center rounded-md text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50">
                    <Trash2 size={15} />
                  </button>
                </div>
              )}
            </li>
          ))}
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
              className="h-4 w-4 shrink-0 rounded border-gray-300 accent-green-600"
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
    </div>
  );
}
