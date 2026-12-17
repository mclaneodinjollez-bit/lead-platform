import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import KnowledgeManager from '../components/KnowledgeManager';
import { BookOpen, Database, RefreshCw } from 'lucide-react';
import api from '../api/client';
import { Badge, Card, ErrorAlert, Notice, formatDate, secondaryButton } from '../components/studio-ui';

interface IndexStatus {
  items: number;
  indexedItems: number;
  chunks: number;
  pgvector: boolean;
  lastIndexedAt: string | null;
}

export default function Knowledge() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [reindexing, setReindexing] = useState(false);
  const [notice, setNotice] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.get('/knowledge/index/status');
      setStatus(res.data as IndexStatus);
      setStatusError('');
    } catch (e: any) {
      setStatusError(e.response?.data?.error || 'Could not read the knowledge index status.');
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const reindex = async () => {
    setReindexing(true);
    setStatusError('');
    setNotice('');
    try {
      const res = await api.post('/knowledge/reindex');
      if (res.data?.status) setStatus(res.data.status as IndexStatus);
      setNotice(
        `Reindexed ${Number(res.data?.items || 0)} knowledge item${Number(res.data?.items || 0) === 1 ? '' : 's'} into ${Number(res.data?.chunks || 0)} search chunks.`
      );
    } catch (e: any) {
      setStatusError(e.response?.data?.error || 'Reindexing failed.');
    } finally {
      setReindexing(false);
    }
  };

  return (
    <div className="min-w-0">
      <div className="mb-5 flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
          <BookOpen size={22} />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Knowledge Base</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Everything your assistant is allowed to know: written facts plus files — PDFs, price lists, product
            photos, training videos and more. Add a short note with each file so the assistant describes it correctly.
          </p>
        </div>
      </div>

      <KnowledgeManager canEdit={canEdit} />

      <div className="mt-6">
        <Card
          title={
            <span className="inline-flex items-center gap-2">
              <Database size={16} className="text-emerald-600" /> Assistant search index
            </span>
          }
          actions={
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={loadStatus} className={secondaryButton}>
                <RefreshCw size={14} /> Refresh
              </button>
              {canEdit && (
                <button type="button" onClick={reindex} disabled={reindexing} className={secondaryButton}>
                  <RefreshCw size={14} className={reindexing ? 'animate-spin' : ''} /> {reindexing ? 'Reindexing…' : 'Reindex knowledge'}
                </button>
              )}
            </div>
          }
        >
          <p className="mb-3 text-xs text-slate-500">
            Your assistant searches the most relevant chunks of your knowledge instead of loading everything into every prompt.
            Content is indexed automatically when you add, edit or upload knowledge items; use reindex after bulk changes or after the migration.
          </p>
          <ErrorAlert message={statusError} onDismiss={() => setStatusError('')} />
          <Notice message={notice} />
          {!status ? (
            <p className="text-sm text-slate-500">Loading index status…</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Items indexed</p>
                <p className="mt-1 text-xl font-bold text-slate-900">
                  {status.indexedItems} <span className="text-sm font-normal text-slate-500">of {status.items}</span>
                </p>
                {status.items > status.indexedItems && (
                  <p className="mt-1 text-[11px] text-amber-700">{status.items - status.indexedItems} item(s) not indexed yet — run reindex.</p>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Search chunks</p>
                <p className="mt-1 text-xl font-bold text-slate-900">{Number(status.chunks || 0).toLocaleString()}</p>
                <p className="mt-1 text-[11px] text-slate-500">overlapping passages for retrieval</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Search mode</p>
                <div className="mt-1.5">
                  <Badge tone={status.pgvector ? 'ok' : 'muted'}>
                    {status.pgvector ? 'pgvector semantic search' : 'keyword search (pgvector not enabled)'}
                  </Badge>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {status.pgvector ? 'Embeddings are stored in Postgres and ranked by similarity.' : 'Ranking falls back to lexical overlap until the vector extension is enabled.'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last indexed</p>
                <p className="mt-1 text-sm font-medium text-slate-900">{formatDate(status.lastIndexedAt)}</p>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
