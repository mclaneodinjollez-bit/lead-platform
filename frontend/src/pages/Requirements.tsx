import { useEffect, useState } from 'react';
import api from '../api/client';
import { Plus, Trash2, Upload, FileText, Link as LinkIcon } from 'lucide-react';

export default function Requirements() {
  const [reqs, setReqs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', category: 'general', external_link: '' });
  const [uploading, setUploading] = useState<string | null>(null);

  const fetchReqs = async () => {
    setLoading(true);
    try {
      const res = await api.get('/requirements');
      setReqs(res.data);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchReqs(); }, []);

  const createReq = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/requirements', form);
      setShowCreate(false);
      setForm({ title: '', description: '', category: 'general', external_link: '' });
      fetchReqs();
    } catch (err: any) { alert(err.response?.data?.error || 'Failed'); }
  };

  const deleteReq = async (id: string) => {
    if (!confirm('Delete this requirement?')) return;
    try { await api.delete(`/requirements/${id}`); fetchReqs(); } catch (e) { console.error(e); }
  };

  const uploadFile = async (id: string, file: File) => {
    setUploading(id);
    const formData = new FormData();
    formData.append('file', file);
    try {
      await api.post(`/requirements/${id}/upload`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      fetchReqs();
    } catch (e) { console.error(e); }
    finally { setUploading(null); }
  };

  const categoryIcon = (cat: string) => {
    if (cat === 'link') return <LinkIcon size={16} />;
    return <FileText size={16} />;
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20';

  return (
    <div className="min-w-0">
      <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Requirements</h1>
        <button
          onClick={() => setShowCreate(true)}
          className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-green-600 px-4 text-sm font-medium text-white transition-colors hover:bg-green-700"
        >
          <Plus size={16} className="shrink-0" /> New Requirement
        </button>
      </div>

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
                  <div className="shrink-0 rounded-lg bg-green-50 p-2 text-green-600">
                    {categoryIcon(r.category)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words font-semibold text-gray-900">{r.title}</h3>
                    <p className="mt-1 break-words text-sm text-gray-500">{r.description}</p>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-400">
                      <span className="break-words">Category: {r.category}</span>
                      {r.file_name && <span className="break-words">File: {r.file_name}</span>}
                      {r.external_link && <span className="break-all">Link: {r.external_link}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center justify-end gap-1 self-end sm:self-auto">
                  <label className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100">
                    <Upload size={16} />
                    <input
                      type="file"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.[0]) uploadFile(r.id, e.target.files[0]);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="Delete requirement"
                    onClick={() => deleteReq(r.id)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-red-500 transition-colors hover:bg-red-50"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              {uploading === r.id && <p className="mt-2 text-xs text-blue-500">Uploading...</p>}
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowCreate(false)}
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
                placeholder="Title *"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
                className={`${inputClass} h-10`}
              />
              <textarea
                placeholder="Description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className={`${inputClass} resize-y`}
                rows={3}
              />
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className={`${inputClass} h-10`}
              >
                <option value="general">General</option>
                <option value="application">Application</option>
                <option value="document">Document</option>
                <option value="link">Link</option>
                <option value="form">Form</option>
                <option value="brochure">Brochure</option>
              </select>
              <input
                placeholder="External Link (optional)"
                value={form.external_link}
                onChange={(e) => setForm({ ...form, external_link: e.target.value })}
                className={`${inputClass} h-10`}
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex h-10 items-center justify-center rounded-lg bg-green-600 px-4 text-sm font-medium text-white transition-colors hover:bg-green-700"
                >
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
