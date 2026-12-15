import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { CheckCircle, XCircle, Clock, CalendarClock, Ban, X, Loader2 } from 'lucide-react';

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function FollowUps() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role !== 'viewer';

  const [followups, setFollowups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [reschedule, setReschedule] = useState<any>(null);
  const [editWhen, setEditWhen] = useState('');
  const [editChannel, setEditChannel] = useState('whatsapp');
  const [editError, setEditError] = useState('');

  const fetchFollowups = async () => {
    setLoading(true);
    try {
      const res = await api.get('/dashboard/followups');
      setFollowups(Array.isArray(res.data) ? res.data : []);
      setError('');
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load follow-ups.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchFollowups(); }, []);

  const statusColor = (s: string) => {
    const colors: Record<string, string> = {
      pending: 'bg-emerald-100 text-emerald-700',
      processing: 'bg-emerald-100 text-emerald-700',
      sent: 'bg-emerald-100 text-emerald-700',
      cancelled: 'bg-gray-100 text-gray-700',
      failed: 'bg-emerald-100 text-emerald-700',
      skipped: 'bg-gray-200 text-gray-600',
    };
    return colors[s] || 'bg-gray-100 text-gray-700';
  };

  const statusIcon = (s: string) => {
    if (s === 'sent') return <CheckCircle size={16} className="shrink-0 text-emerald-500" />;
    if (s === 'failed') return <XCircle size={16} className="shrink-0 text-emerald-500" />;
    if (s === 'processing') return <Loader2 size={16} className="shrink-0 animate-spin text-emerald-500" />;
    return <Clock size={16} className="shrink-0 text-emerald-500" />;
  };

  const cancelFollowUp = async (f: any) => {
    if (!confirm(`Cancel follow-up #${f.followup_number} for ${f.full_name || f.phone}?`)) return;
    setBusyId(f.id);
    setError('');
    try {
      await api.patch(`/dashboard/followups/${f.id}`, { status: 'cancelled' });
      await fetchFollowups();
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not cancel the follow-up.');
    } finally {
      setBusyId(null);
    }
  };

  const openReschedule = (f: any) => {
    setReschedule(f);
    setEditWhen(toLocalInputValue(f.scheduled_at));
    setEditChannel(f.channel || 'whatsapp');
    setEditError('');
  };

  const saveReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reschedule) return;
    if (!editWhen) {
      setEditError('Choose a date and time.');
      return;
    }
    const when = new Date(editWhen);
    if (Number.isNaN(when.getTime())) {
      setEditError('Choose a valid date and time.');
      return;
    }
    setBusyId(reschedule.id);
    setEditError('');
    try {
      await api.patch(`/dashboard/followups/${reschedule.id}`, {
        scheduled_at: when.toISOString(),
        channel: editChannel,
      });
      setReschedule(null);
      await fetchFollowups();
    } catch (err: any) {
      setEditError(err.response?.data?.error || 'Could not reschedule the follow-up.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-w-0">
      <h1 className="mb-5 text-xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-2xl">Follow-up Calendar</h1>

      {error && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" onClick={() => setError('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[30vh] items-center justify-center text-sm text-gray-400">Loading...</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-gray-100 bg-gray-50">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Lead</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">#</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Scheduled</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Channel</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Status</th>
                  {canEdit && <th className="whitespace-nowrap px-4 py-3 text-right font-medium text-gray-500">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {followups.map((f) => {
                  const busy = busyId === f.id;
                  const canReschedule = canEdit && f.status !== 'sent' && f.status !== 'processing';
                  const canCancel = canEdit && ['pending', 'failed', 'skipped'].includes(f.status);
                  return (
                    <tr key={f.id} className="border-b border-gray-50 align-top last:border-b-0 hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => navigate(`/leads/${f.lead_id}`)}
                          className="text-left font-medium text-gray-900 hover:text-emerald-700 hover:underline"
                        >
                          {f.full_name || f.phone}
                        </button>
                        <div className="text-xs text-gray-500">{f.phone}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-gray-700">{f.followup_number}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-gray-600">
                        {new Date(f.scheduled_at).toLocaleString()}
                        {f.sent_at && (
                          <div className="text-xs text-emerald-600">Sent {new Date(f.sent_at).toLocaleString()}</div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-gray-600">{f.channel}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${statusColor(f.status)}`}>
                          {statusIcon(f.status)} {f.status}
                        </span>
                        {f.error_message && (
                          <p className="mt-1.5 max-w-[15rem] break-words text-xs text-gray-500">{f.error_message}</p>
                        )}
                        {f.attempts > 0 && f.status !== 'sent' && (
                          <p className="mt-0.5 text-[11px] text-gray-400">Attempts: {f.attempts}</p>
                        )}
                      </td>
                      {canEdit && (
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canReschedule && (
                              <button
                                type="button"
                                onClick={() => openReschedule(f)}
                                disabled={busy}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <CalendarClock size={14} className="shrink-0" /> Reschedule
                              </button>
                            )}
                            {canCancel && (
                              <button
                                type="button"
                                onClick={() => cancelFollowUp(f)}
                                disabled={busy}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-2.5 text-xs font-medium text-emerald-600 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Ban size={14} className="shrink-0" /> Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {followups.length === 0 && (
                  <tr>
                    <td colSpan={canEdit ? 6 : 5} className="px-4 py-10 text-center text-gray-400">No follow-ups scheduled</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reschedule && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !busyId && setReschedule(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reschedule-title"
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="reschedule-title" className="text-lg font-bold text-gray-900">Reschedule Follow-up</h2>
                <p className="mt-0.5 break-words text-sm text-gray-500">
                  Follow-up #{reschedule.followup_number} for {reschedule.full_name || reschedule.phone}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => !busyId && setReschedule(null)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
              >
                <X size={18} />
              </button>
            </div>

            {editError && (
              <div role="alert" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{editError}</div>
            )}

            <form onSubmit={saveReschedule} className="space-y-4">
              <div>
                <label htmlFor="reschedule-when" className="mb-1 block text-sm font-medium text-gray-700">New date and time</label>
                <input
                  id="reschedule-when"
                  type="datetime-local"
                  value={editWhen}
                  onChange={(e) => setEditWhen(e.target.value)}
                  disabled={Boolean(busyId)}
                  required
                  className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50"
                />
                <p className="mt-1 text-xs text-gray-500">Shown in your local time.</p>
              </div>
              <div>
                <label htmlFor="reschedule-channel" className="mb-1 block text-sm font-medium text-gray-700">Channel</label>
                <select
                  id="reschedule-channel"
                  value={editChannel}
                  onChange={(e) => setEditChannel(e.target.value)}
                  disabled={Boolean(busyId)}
                  className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50"
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">Email</option>
                  <option value="sms">SMS</option>
                  <option value="both">WhatsApp and Email</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReschedule(null)}
                  disabled={Boolean(busyId)}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyId)}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busyId ? 'Saving...' : 'Save New Time'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
