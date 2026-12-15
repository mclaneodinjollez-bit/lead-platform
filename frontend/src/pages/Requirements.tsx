import { useEffect, useState } from 'react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Plus, Trash2, Upload, FileText, Link as LinkIcon, XCircle } from 'lucide-react';

const EMPTY_FORM = {
  title: '',
  description: '',
  category: 'general',
  external_link: '',
  applies_to_products: '',
};

export default function Requirements() {
  const { user } = useAuth();
  const canEdit = ['admin', 'super_admin', 'sales_manager'].includes(user?.role || '');

  const [reqs, setReqs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [uploading, setUploading] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState('');

  const fetchReqs = async () => {
    setLoading(true);
    try {
      const res = await api.get('/requirements');
      setReqs(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Could not load requirements.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchReqs(); }, []);

  const createReq = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setCreating(true);
    try {
      const appliesTo = form.applies_to_products
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      await api.post('/requirements', {
        title: form.title,
        description: form.description,
        category: form.category,
        external_link: form.external_link.trim() || null,
        applies_to_products: appliesTo,
      });
      setShowCreate(false);
      setForm(EMPTY_FORM);
      await fetchReqs();
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Could not create the requirement.');
    } finally {
      setCreating(false);
    }
  };

  const deleteReq = async (id: string) => {
    if (!confirm('Delete this requirement?')) return;
    setActionError('');
    try {
      await api.delete(`/requirements/${id}`);
      await fetchReqs();
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Could not delete the requirement.');
    }
  };

  const uploadFile = async (id: string, file: File) => {
    setUploading(id);
    setActionError('');
    const formData = new FormData();
    formData.append('file', file);
    try {
      await api.post(`/requirements/${id}/upload`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      await fetchReqs();
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Could not upload the file.');
    } finally {
      setUploading(null);
    }
  };

  const categoryIcon = (cat: string) => {
    if (cat === 'link') return <LinkIcon size={16} />;
    return <FileText size={16} />;
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50';

  return (
    <div className="min-w-0">
      <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Requirements</h1>
          <p className="mt-1 text-sm text-gray-500">Documents, forms and links the bot and team can send to leads.</p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setActionError('');
              setShowCreate(true);
            }}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
          >
            <Plus size={16} className="shrink-0" /> New Requirement
          </button>
        )}
      </div>

      {actionError && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="flex min-w-0 items-start gap-2">
            <XCircle size={16} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{actionError}</span>
          </span>
          <button type="button" onClick={() => setActionError('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[30vh] items-center justify-center text-sm text-gray-400">Loading...</div>
      ) : reqs.length === 0 ? (
        <div className="rounded-xl border border-gray-100 bg-white px-4 py-12 text-center text-sm text-gray-400 shadow-sm">
          No requirements yet
        </div>
      ) : (
        <div className="grid gap-4">
          {reqs.map((r) => (
            <div key={r.id} className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="shrink-0 rounded-lg bg-emerald-50 p-2 text-emerald-600">
                    {categoryIcon(r.category)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words font-semibold text-gray-900">{r.title}</h3>
                    {r.description && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-500">{r.description}</p>}
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-400">
                      <span className="break-words">Category: {r.category}</span>
                      {r.file_name && (
                        <span className="break-words">
                          File:{' '}
                          {r.download_url ? (
                            <a
                              href={r.download_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-emerald-600 hover:underline"
                            >
                              {r.file_name}
                            </a>
                          ) : r.file_name}
                        </span>
                      )}
                      {r.external_link && <span className="break-all">Link: {r.external_link}</span>}
                      {Array.isArray(r.applies_to_products) && r.applies_to_products.length > 0 && (
                        <span className="break-words">Products: {r.applies_to_products.join(', ')}</span>
                      )}
                      {(!Array.isArray(r.applies_to_products) || r.applies_to_products.length === 0) && (
                        <span>Products: All</span>
                      )}
                      {r.is_active === false && <span className="font-medium text-emerald-600">Inactive</span>}
                    </div>
                  </div>
                </div>
                {canEdit && (
                  <div className="flex shrink-0 items-center justify-end gap-1 self-end sm:self-auto">
                    <label
                      className={`inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 ${uploading === r.id ? 'pointer-events-none opacity-50' : ''}`}
                      title={`Upload file for ${r.title}`}
                    >
                      <Upload size={16} />
                      <input
                        type="file"
                        className="hidden"
                        disabled={uploading === r.id}
                        accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.txt,.csv,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) uploadFile(r.id, file);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={`Delete ${r.title}`}
                      onClick={() => deleteReq(r.id)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-emerald-500 transition-colors hover:bg-emerald-50"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                )}
              </div>
              {uploading === r.id && <p className="mt-2 text-xs text-emerald-500">Uploading...</p>}
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !creating && setShowCreate(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-requirement-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl bg-white p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="new-requirement-title" className="mb-4 text-lg font-bold text-gray-900">New Requirement</h2>
            <form onSubmit={createReq} className="space-y-3">
              <input
                aria-label="Title"
                placeholder="Title *"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
                disabled={creating}
                className={`${inputClass} h-10`}
              />
              <textarea
                aria-label="Description"
                placeholder="Description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                disabled={creating}
                className={`${inputClass} resize-y`}
                rows={3}
              />
              <select
                aria-label="Category"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                disabled={creating}
                className={`${inputClass} h-10`}
              >
                <option value="general">General</option>
                <option value="application">Application</option>
                <option value="document">Document</option>
                <option value="link">Link</option>
                <option value="form">Form</option>
                <option value="brochure">Brochure</option>
              </select>
              <div>
                <input
                  aria-label="Applies to products"
                  placeholder="Applies to products (comma-separated, blank = all)"
                  value={form.applies_to_products}
                  onChange={(e) => setForm({ ...form, applies_to_products: e.target.value })}
                  disabled={creating}
                  className={`${inputClass} h-10`}
                />
                <p className="mt-1 text-xs text-gray-500">
                  Leave blank to send this for every product. For example: Personal Loan, Business Loan.
                </p>
              </div>
              <input
                aria-label="External link"
                placeholder="External Link (optional)"
                value={form.external_link}
                onChange={(e) => setForm({ ...form, external_link: e.target.value })}
                disabled={creating}
                className={`${inputClass} h-10`}
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  disabled={creating}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex h-10 items-center justify-center rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {creating ? 'Creating...' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
