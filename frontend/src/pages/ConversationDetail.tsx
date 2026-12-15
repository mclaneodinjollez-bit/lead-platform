import React, { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { ArrowLeft, Send } from 'lucide-react';

export default function ConversationDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [messages, setMessages] = useState<any[]>([]);
  const [conv, setConv] = useState<any>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const messagesContainerRef = useRef<HTMLDivElement>(null);

  const fetchMessages = async () => {
    try {
      const res = await api.get(`/conversations/${id}/messages`);
      setMessages((prev) => {
        const next = Array.isArray(res.data) ? res.data : [];
        // The chat polls every few seconds; keep the previous array when nothing
        // changed so React does not re-render and the scroll position stays put.
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    } catch (e) {
      console.error(e);
    }
  };

  const fetchConv = async () => {
    try {
      const res = await api.get('/conversations');
      const found = res.data.data.find((c: any) => c.id === id);
      setConv(found);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    fetchMessages();
    fetchConv();
    const interval = setInterval(fetchMessages, 5000);
    return () => clearInterval(interval);
  }, [id]);

  const lastMessageId = messages.length > 0 ? messages[messages.length - 1].id : null;
  const lastMessageCount = messages.length;

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    // Only scroll the message pane (never the page) and only when a message
    // actually arrives, so polling does not cause constant movement.
    el.scrollTop = el.scrollHeight;
  }, [lastMessageId, lastMessageCount]);

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    try {
      await api.post(`/conversations/${id}/messages`, { content: text });
      setText('');
      fetchMessages();
    } catch (e) {
      console.error(e);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 items-center gap-2 sm:mb-4 sm:gap-3">
        <button
          type="button"
          onClick={() => navigate('/conversations')}
          aria-label="Back to conversations"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="truncate text-base font-semibold text-gray-900 sm:text-lg">
            {conv?.full_name || conv?.phone || 'Conversation'}
          </h2>
          {conv && <span className="truncate text-sm text-gray-500">{conv.phone}</span>}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        <div
          ref={messagesContainerRef}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4"
        >
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] break-words rounded-2xl px-3.5 py-2 text-sm sm:max-w-[70%] sm:px-4 ${
                m.direction === 'outbound'
                  ? 'rounded-br-md bg-green-600 text-white'
                  : 'rounded-bl-md bg-gray-100 text-gray-900'
              }`}>
                <p className="whitespace-pre-wrap break-words">{m.content}</p>
                <p className={`mt-1 text-[11px] sm:text-xs ${m.direction === 'outbound' ? 'text-green-100' : 'text-gray-400'}`}>
                  {m.sent_by} &middot; {new Date(m.created_at).toLocaleTimeString()}
                </p>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={sendMessage} className="flex shrink-0 items-center gap-2 border-t border-gray-100 p-3 sm:p-4">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type a message..."
            className="h-10 min-w-0 flex-1 rounded-full border border-gray-300 bg-white px-4 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/20"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label="Send message"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green-600 text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}
