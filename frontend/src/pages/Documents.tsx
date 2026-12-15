import { useEffect, useState } from 'react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Upload, Trash2, File, XCircle } from 'lucide-react';

export default function Documents() {
  const { user } = useAuth();
  const canEdit = ['admin', 'super_admin', 'sales_manager'].includes(user?.role || '');

  const [docs, setDocs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [actionError, setActionError] = useState('');

  const fetchDocs = async () => {
    setLoading(true);
    try {
      const res = await api.get('/documents');
      setDocs(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Could not load documents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchDocs(); }, []);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setActionError('');
    const formData = new FormData();
    formData.append('file', file);
    try {
      await api.post('/documents/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      await fetchDocs();
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const deleteDoc = async (doc: any) => {
    if (!confirm(`Delete ${doc.name}?`)) return;
    setActionError('');
    try {
      await api.delete(`/documents/${doc.id}`);
      await fetchDocs();
    } catch (err: any) {
      setActionError(err.response?.data?.error || 'Could not delete the document.');
    }
  };

  const formatSize = (bytes: number) => {
    if (!bytes) return '—';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  };

  return (
    <div className="min-w-0">
      <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Documents</h1>
          <p className="mt-1 text-sm text-gray-500">Shared files for your team and leads.</p>
        </div>
        {canEdit && (
          <label className={`inline-flex h-10 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 ${uploading ? 'pointer-events-none opacity-50' : ''}`}>
            <Upload size={16} className="shrink-0" /> {uploading ? 'Uploading...' : 'Upload'}
            <input
              type="file"
              className="hidden"
              onChange={handleUpload}
              disabled={uploading}
              accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.txt,.csv,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"
            />
          </label>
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
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-gray-100 bg-gray-50">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Name</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Type</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Size</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Uploaded</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium text-gray-500">Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-b border-gray-50 last:border-b-0 hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <File size={16} className="shrink-0 text-gray-400" />
                        <a
                          href={d.download_url || d.file_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all font-medium text-emerald-600 hover:underline"
                        >
                          {d.name}
                        </a>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-500">{d.mime_type}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-500">{formatSize(d.file_size)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-500">{new Date(d.created_at).toLocaleDateString()}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {canEdit ? (
                        <button
                          type="button"
                          aria-label={`Delete ${d.name}`}
                          onClick={() => deleteDoc(d)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-emerald-500 transition-colors hover:bg-emerald-50"
                        >
                          <Trash2 size={16} />
                        </button>
                      ) : (
                        <span className="text-xs text-gray-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {docs.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-gray-400">No documents uploaded</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
