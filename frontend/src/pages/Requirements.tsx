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

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Requirements</h1>
        <button onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700">
          <Plus size={16} /> New Requirement
        </button>
      </div>

      {loading ? (
        <div className="text-center py-10 text-gray-400">Loading...</div>
      ) : (
        <div className="grid gap-4">
          {reqs.map((r) => (
            <div key={r.id} className="bg-white rounded-xl shadow-sm p-5 border border-gray-100">
              <div className="flex items-start justify-between">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-green-50 rounded-lg text-green-600">
                    {categoryIcon(r.category)}
                  </div>
                  <div>
                    <h3 className="font-semibold text-gray-900">{r.title}</h3>
                    <p className="text-sm text-gray-500 mt-1">{r.description}</p>
                    <div className="flex gap-3 mt-2 text-xs text-gray-400">
                      <span>Category: {r.category}</span>
                      {r.file_name && <span>File: {r.file_name}</span>}
                      {r.external_link && <span>Link: {r.external_link}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="cursor-pointer p-2 hover:bg-gray-100 rounded-lg text-gray-500">
                    <Upload size={16} />
                    <input type="file" className="hidden" onChange={(e) => {
                      if (e.target.files?.[0]) uploadFile(r.id, e.target.files[0]);
                    }} />
                  </label>
                  <button onClick={() => deleteReq(r.id)} className="p-2 hover:bg-red-50 rounded-lg text-red-500">
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              {uploading === r.id && <p className="text-xs text-blue-500 mt-2">Uploading...</p>}
            </div>
          ))}
          {reqs.length === 0 && <p className="text-center py-10 text-gray-400">No requirements yet</p>}
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-full max-w-md">
            <h2 className="text-lg font-bold mb-4">New Requirement</h2>
            <form onSubmit={createReq} className="space-y-4">
              <input placeholder="Title *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required
                className="w-full px-4 py-2 border rounded-lg text-sm" />
              <textarea placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-4 py-2 border rounded-lg text-sm" rows={3} />
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-4 py-2 border rounded-lg text-sm">
                <option value="general">General</option>
                <option value="application">Application</option>
                <option value="document">Document</option>
                <option value="link">Link</option>
                <option value="form">Form</option>
                <option value="brochure">Brochure</option>
              </select>
              <input placeholder="External Link (optional)" value={form.external_link} onChange={(e) => setForm({ ...form, external_link: e.target.value })}
                className="w-full px-4 py-2 border rounded-lg text-sm" />
              <div className="flex gap-2 justify-end">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm">Create</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
