import React, { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { ArrowLeft, Send, FileText, UserCheck, Bot, ExternalLink, ChevronUp } from 'lucide-react';

const PAGE_SIZE = 50;

function sortMessages(rows: any[]): any[] {
  return [...rows].sort((a, b) => {
    const diff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
  });
}

function mergeMessages(prev: any[], incoming: any[]): any[] {
  const map = new Map<string, any>();
  for (const m of prev) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return sortMessages(Array.from(map.values()));
}

function statusColor(s: string) {
  const colors: Record<string, string> = {
    open: 'bg-emerald-100 text-emerald-700',
    closed: 'bg-gray-100 text-gray-700',
    pending: 'bg-emerald-100 text-emerald-700',
    bot: 'bg-emerald-100 text-emerald-700',
    human: 'bg-emerald-100 text-emerald-700',
  };
  return colors[s] || 'bg-gray-100 text-gray-700';
}

function deliveryLabel(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    sent: { label: 'Sent', cls: 'text-emerald-100' },
    delivered: { label: 'Delivered', cls: 'text-emerald-100' },
    read: { label: 'Read', cls: 'text-emerald-100' },
    failed: { label: 'Failed', cls: 'text-emerald-200' },
  };
  return map[status] || { label: status, cls: 'text-emerald-100' };
}

export default function ConversationDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role !== 'viewer';

  const [messages, setMessages] = useState<any[]>([]);
  const [conv, setConv] = useState<any>(null);
  const [team, setTeam] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [oldestPage, setOldestPage] = useState(1);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [error, setError] = useState('');
  const [updating, setUpdating] = useState(false);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const oldestPageRef = useRef(1);
  const nearBottomRef = useRef(true);
  const lastMessageIdRef = useRef<string | null>(null);
  const didInitialScrollRef = useRef(false);

  const fetchLatestMessages = async (conversationId: string) => {
    try {
      const res = await api.get(`/conversations/${conversationId}/messages`, {
        params: { page: 1, limit: PAGE_SIZE },
      });
      const rows = Array.isArray(res.data?.data) ? res.data.data : [];
      const hasMore = Boolean(res.data?.pagination?.hasMore);
      if (oldestPageRef.current === 1) setHasMoreOlder(hasMore);
      setMessages((prev) => {
        const next = mergeMessages(prev, rows);
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    } catch (e) {
      console.error(e);
    }
  };

  const fetchConv = async (conversationId: string) => {
    try {
      const res = await api.get(`/conversations/${conversationId}`);
      setConv(res.data);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    if (!id) return;
    setMessages([]);
    setConv(null);
    setOldestPage(1);
    oldestPageRef.current = 1;
    setHasMoreOlder(false);
    setError('');
    didInitialScrollRef.current = false;
    lastMessageIdRef.current = null;
    nearBottomRef.current = true;

    fetchLatestMessages(id);
    fetchConv(id);
    api.get('/users').then((res) => setTeam(Array.isArray(res.data) ? res.data : [])).catch(() => setTeam([]));

    const messageInterval = setInterval(() => fetchLatestMessages(id), 5000);
    const convInterval = setInterval(() => fetchConv(id), 10000);
    return () => {
      clearInterval(messageInterval);
      clearInterval(convInterval);
    };
  }, [id]);

  // Scroll the message pane (never the page). On first load jump to the newest
  // message; afterwards only follow new messages when the reader is near the bottom.
  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el || messages.length === 0) return;
    const last = messages[messages.length - 1];
    const lastId = last?.id || null;
    if (lastId === lastMessageIdRef.current) return;
    lastMessageIdRef.current = lastId;
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const handleScroll = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const loadOlder = async () => {
    if (!id || loadingOlder || !hasMoreOlder) return;
    const nextPage = oldestPageRef.current + 1;
    const el = messagesContainerRef.current;
    const previousHeight = el?.scrollHeight || 0;
    const previousTop = el?.scrollTop || 0;
    setLoadingOlder(true);
    setError('');
    try {
      const res = await api.get(`/conversations/${id}/messages`, {
        params: { page: nextPage, limit: PAGE_SIZE },
      });
      const rows = Array.isArray(res.data?.data) ? res.data.data : [];
      setMessages((prev) => mergeMessages(prev, rows));
      oldestPageRef.current = nextPage;
      setOldestPage(nextPage);
      setHasMoreOlder(Boolean(res.data?.pagination?.hasMore));
      // Keep the currently visible messages in place after older ones are prepended.
      requestAnimationFrame(() => {
        const container = messagesContainerRef.current;
        if (!container) return;
        const addedHeight = container.scrollHeight - previousHeight;
        container.scrollTop = previousTop + addedHeight;
        nearBottomRef.current = false;
      });
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not load earlier messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      await api.post(`/conversations/${id}/messages`, { content: text });
      setText('');
      nearBottomRef.current = true;
      await fetchLatestMessages(id!);
      await fetchConv(id!);
    } catch (err: any) {
      const data = err.response?.data;
      const detail = data?.detail && data.detail !== data.error ? ` (${data.detail})` : '';
      setError(`${data?.error || 'Message could not be sent.'}${detail}`);
    } finally {
      setSending(false);
    }
  };

  const updateConversation = async (payload: { status?: string; assigned_to?: string | null }) => {
    if (!id) return;
    setUpdating(true);
    setError('');
    try {
      const res = await api.put(`/conversations/${id}`, payload);
      setConv((prev: any) => ({ ...prev, ...res.data }));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not update the conversation.');
    } finally {
      setUpdating(false);
    }
  };

  const takeOver = () => updateConversation({ status: 'human', assigned_to: conv?.assigned_to || user?.id || null });
  const returnToBot = () => updateConversation({ status: 'bot' });

  const isHuman = conv?.status === 'human';

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 sm:mb-4">
        <button
          type="button"
          onClick={() => navigate('/conversations')}
          aria-label="Back to conversations"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="truncate text-base font-semibold text-gray-900 sm:text-lg">
            {conv?.full_name || conv?.phone || 'Conversation'}
          </h2>
          {conv?.phone && <span className="truncate text-sm text-gray-500">{conv.phone}</span>}
          {conv?.status && (
            <span className={`inline-flex shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${statusColor(conv.status)}`}>
              {conv.status === 'human' ? 'Human handoff' : conv.status === 'bot' ? 'Bot' : conv.status}
            </span>
          )}
          {conv?.opted_out && (
            <span className="inline-flex shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">opted out</span>
          )}
        </div>
        {canEdit && conv && (
          <div className="flex flex-wrap items-center gap-2">
            {conv.lead_id && (
              <button
                type="button"
                onClick={() => navigate(`/leads/${conv.lead_id}`)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
              >
                <ExternalLink size={14} className="shrink-0" /> View Lead
              </button>
            )}
            {isHuman ? (
              <button
                type="button"
                onClick={returnToBot}
                disabled={updating}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Bot size={14} className="shrink-0" /> Return to Bot
              </button>
            ) : (
              <button
                type="button"
                onClick={takeOver}
                disabled={updating}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <UserCheck size={14} className="shrink-0" /> Take Over
              </button>
            )}
            <select
              aria-label="Assigned team member"
              value={conv.assigned_to || ''}
              disabled={updating}
              onChange={(e) => updateConversation({ assigned_to: e.target.value || null })}
              className="h-9 max-w-[9.5rem] rounded-lg border border-gray-300 bg-white px-2 text-xs text-gray-700 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-50"
            >
              <option value="">Unassigned</option>
              {team.filter((m) => m.role !== 'viewer').map((m) => (
                <option key={m.id} value={m.id}>{m.first_name} {m.last_name}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {isHuman && (
        <div className="mb-3 shrink-0 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          A team member has taken over this conversation. Bot replies and automatic follow-ups are turned off for it.
        </div>
      )}
      {conv?.opted_out && (
        <div className="mb-3 shrink-0 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          This lead opted out of messages. They must reply START before anything can be sent.
        </div>
      )}
      {error && (
        <div role="alert" className="mb-3 flex shrink-0 items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" onClick={() => setError('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        <div
          ref={messagesContainerRef}
          onScroll={handleScroll}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4"
        >
          {hasMoreOlder && (
            <div className="flex justify-center pb-1">
              <button
                type="button"
                onClick={loadOlder}
                disabled={loadingOlder}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ChevronUp size={14} className="shrink-0" />
                {loadingOlder ? 'Loading...' : `Load earlier messages${oldestPage > 1 ? '' : ''}`}
              </button>
            </div>
          )}

          {messages.length === 0 && (
            <p className="py-10 text-center text-sm text-gray-400">No messages yet</p>
          )}

          {messages.map((m) => {
            const outbound = m.direction === 'outbound';
            const delivery = outbound && m.whatsapp_status ? deliveryLabel(m.whatsapp_status) : null;
            const senderName = m.sender_first
              ? `${m.sender_first}${m.sender_last ? ` ${m.sender_last}` : ''}`
              : null;
            const caption =
              m.message_type === 'image'
                ? (m.content && m.content !== '[Image]' ? m.content : '')
                : m.message_type === 'document'
                  ? (m.content && !String(m.content).startsWith('[Document') ? m.content : '')
                  : m.content;

            return (
              <div key={m.id} className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] break-words rounded-2xl px-3.5 py-2 text-sm sm:max-w-[70%] sm:px-4 ${
                  outbound
                    ? 'rounded-br-md bg-emerald-600 text-white'
                    : 'rounded-bl-md bg-gray-100 text-gray-900'
                }`}>
                  {m.message_type === 'image' && m.media_url && (
                    <a href={m.media_url} target="_blank" rel="noreferrer" className="mb-1.5 block">
                      <img
                        src={m.media_url}
                        alt={m.media_filename || 'Image attachment'}
                        className="max-h-64 w-auto max-w-full rounded-lg"
                      />
                    </a>
                  )}
                  {m.message_type === 'document' && m.media_url && (
                    <a
                      href={m.media_url}
                      target="_blank"
                      rel="noreferrer"
                      className={`mb-1.5 flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium underline ${
                        outbound ? 'bg-emerald-700/40 text-white' : 'bg-white text-emerald-700'
                      }`}
                    >
                      <FileText size={14} className="shrink-0" />
                      <span className="min-w-0 break-all">{m.media_filename || 'Document'}</span>
                    </a>
                  )}
                  {caption && <p className="whitespace-pre-wrap break-words">{caption}</p>}
                  {!caption && m.message_type === 'text' && <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                  <p className={`mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] sm:text-xs ${outbound ? 'text-emerald-100' : 'text-gray-400'}`}>
                    <span>{senderName || m.sent_by}</span>
                    <span>&middot;</span>
                    <span>{new Date(m.created_at).toLocaleTimeString()}</span>
                    {delivery && (
                      <>
                        <span>&middot;</span>
                        <span className={delivery.cls}>{delivery.label}</span>
                      </>
                    )}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {canEdit ? (
          <form onSubmit={sendMessage} className="shrink-0 border-t border-gray-100 p-3 sm:p-4">
            <div className="flex items-center gap-2">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={conv?.opted_out ? 'Lead opted out of messages' : 'Type a message...'}
                disabled={Boolean(conv?.opted_out)}
                className="h-10 min-w-0 flex-1 rounded-full border border-gray-300 bg-white px-4 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50 disabled:text-gray-400"
              />
              <button
                type="submit"
                disabled={sending || !text.trim() || Boolean(conv?.opted_out)}
                aria-label="Send message"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send size={16} />
              </button>
            </div>
            {!isHuman && (
              <p className="mt-1.5 px-2 text-[11px] text-gray-400">Sending a manual reply takes the conversation over from the bot.</p>
            )}
          </form>
        ) : (
          <div className="shrink-0 border-t border-gray-100 bg-gray-50 p-3 text-center text-xs text-gray-500 sm:p-4">
            You have read-only access to this conversation.
          </div>
        )}
      </div>
    </div>
  );
}
