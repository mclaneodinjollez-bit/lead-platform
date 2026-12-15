import axios from 'axios';
import config from '../config';
import { aiProviderChain } from './ai';

// Media understanding for inbound WhatsApp media and knowledge imports:
// voice notes are transcribed, images described/OCR'd by a vision-capable
// model, and documents (PDF/TXT/DOCX) have their text extracted locally.
// Everything is best-effort: failures return null and the bot falls back to
// the previous placeholder behaviour.

export interface DownloadedMedia {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

export interface InboundMediaRef {
  url?: string | null;
  id?: string | null;
  mimetype?: string | null;
  fileName?: string | null;
  base64?: string | null;
}

export async function downloadInboundMedia(settings: any, media: InboundMediaRef): Promise<DownloadedMedia | null> {
  try {
    if (media.base64 && typeof media.base64 === 'string' && media.base64.length > 100) {
      const buffer = Buffer.from(media.base64, 'base64');
      if (buffer.length > 0 && buffer.length <= MAX_MEDIA_BYTES) {
        return { buffer, mimeType: String(media.mimetype || 'application/octet-stream'), fileName: String(media.fileName || 'file') };
      }
      return null;
    }

    let url = media.url || '';
    const headers: Record<string, string> = {};

    // Meta Cloud API: the webhook carries a media id, not a direct URL.
    if (!url && media.id) {
      const token = String(settings?.whatsapp_access_token || '');
      if (!token) return null;
      const metaRes = await axios.get(`https://graph.facebook.com/v21.0/${encodeURIComponent(String(media.id))}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15000,
      });
      url = String(metaRes.data?.url || '');
      headers.Authorization = `Bearer ${token}`;
    }
    if (!url) return null;

    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 20000,
      maxContentLength: MAX_MEDIA_BYTES,
      headers,
    });
    const buffer = Buffer.from(res.data);
    if (buffer.length === 0 || buffer.length > MAX_MEDIA_BYTES) return null;
    const contentType = String(res.headers?.['content-type'] || '').split(';')[0].trim();
    return {
      buffer,
      mimeType: String(media.mimetype || contentType || 'application/octet-stream'),
      fileName: String(media.fileName || 'file'),
    };
  } catch (err: any) {
    console.error('Media download failed:', err?.message || err);
    return null;
  }
}

function cleanExtracted(text: string): string {
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 12000);
}

// Extract readable text from a document buffer (PDF / DOCX / text-like).
export async function extractDocumentText(buffer: Buffer, mimeType: string, fileName: string): Promise<string | null> {
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  const mime = String(mimeType || '').toLowerCase();

  try {
    if (mime === 'application/pdf' || ext === 'pdf') {
      const pdfMod: any = await import('pdf-parse' as any).catch(() => null);
      const parsePdf = pdfMod?.default || pdfMod;
      if (typeof parsePdf !== 'function') return null;
      const data = await parsePdf(buffer);
      const text = cleanExtracted(String(data?.text || ''));
      return text || null;
    }

    if (ext === 'docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const mammothMod: any = await import('mammoth');
      const extractRawText = mammothMod.extractRawText || mammothMod.default?.extractRawText;
      if (typeof extractRawText !== 'function') return null;
      const result = await extractRawText({ buffer });
      const text = cleanExtracted(String(result?.value || ''));
      return text || null;
    }

    if (mime.startsWith('text/') || ['txt', 'md', 'csv', 'json', 'log'].includes(ext) || mime === 'application/json') {
      const text = cleanExtracted(buffer.toString('utf8'));
      return text || null;
    }
    return null;
  } catch (err: any) {
    console.error('Document text extraction failed:', err?.message || err);
    return null;
  }
}

interface SpeechCandidate {
  apiKey: string;
  baseUrl: string;
  model: string;
}

function transcribeCandidates(settings: any): SpeechCandidate[] {
  const out: SpeechCandidate[] = [];
  const seen = new Set<string>();
  const push = (c: SpeechCandidate) => {
    const key = `${c.baseUrl}|${c.model}|${c.apiKey.slice(0, 6)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };

  if (config.groqApiKey) {
    push({ apiKey: config.groqApiKey, baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' });
  }
  for (const c of aiProviderChain(settings)) {
    if (c.provider === 'groq') {
      push({ apiKey: c.apiKey, baseUrl: c.baseUrl || 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' });
    } else if ((c.provider === 'openai' || c.provider === 'custom') && c.apiKey && c.apiKey !== 'ollama') {
      push({ apiKey: c.apiKey, baseUrl: c.baseUrl || 'https://api.openai.com/v1', model: 'whisper-1' });
    }
  }
  return out;
}

export async function transcribeAudio(buffer: Buffer, fileName: string, mimeType: string, settings: any): Promise<string | null> {
  const candidates = transcribeCandidates(settings);
  if (candidates.length === 0) return null;

  for (const candidate of candidates) {
    try {
      const form = new FormData();
      const safeName = fileName && /\.[a-z0-9]+$/i.test(fileName) ? fileName : `${fileName || 'voice'}.ogg`;
      form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType || 'audio/ogg' }), safeName);
      form.append('model', candidate.model);
      const base = candidate.baseUrl.replace(/\/$/, '');
      const res = await axios.post(`${base}/audio/transcriptions`, form, {
        headers: { Authorization: `Bearer ${candidate.apiKey}` },
        timeout: 60_000,
        maxContentLength: 30 * 1024 * 1024,
      });
      const text = String(res.data?.text || '').trim();
      if (text) return text.slice(0, 4000);
    } catch (err: any) {
      console.error(
        `Audio transcription failed (${candidate.model}):`,
        err?.response?.data?.error?.message || err?.message || err
      );
    }
  }
  return null;
}

export async function describeImage(buffer: Buffer, mimeType: string, settings: any): Promise<string | null> {
  if (buffer.length > 2.5 * 1024 * 1024) return null;
  const mime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;

  for (const candidate of aiProviderChain(settings)) {
    if (candidate.provider === 'dify') continue;
    try {
      const OpenAI = (await import('openai')).default;
      const client = new OpenAI({
        apiKey: candidate.apiKey,
        baseURL: candidate.baseUrl || undefined,
        timeout: 20000,
        maxRetries: 0,
      });
      const result = await client.chat.completions.create({
        model: candidate.model,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'You are helping a sales assistant understand an image a customer sent on WhatsApp. First transcribe ALL readable text in the image verbatim. Then briefly describe what the image shows and anything relevant to a purchase enquiry (product, price, document type, names/numbers). Be concise and factual; do not invent details.',
              },
              { type: 'image_url', image_url: { url: dataUrl } } as any,
            ],
          },
        ],
        temperature: 0.2,
        max_tokens: 500,
      });
      const content = String(result.choices?.[0]?.message?.content || '').trim();
      if (content) return content.slice(0, 3000);
    } catch (err: any) {
      console.error(
        `Image description failed (${candidate.provider}/${candidate.model}):`,
        err?.response?.data?.error?.message || err?.message || err
      );
    }
  }
  return null;
}

export type MediaKind = 'audio' | 'image' | 'document' | 'video' | 'other';

// One entry point used by both inbound WhatsApp media and knowledge imports.
export async function understandMedia(
  input: { buffer: Buffer; mimeType: string; fileName: string; kind: MediaKind },
  settings: any
): Promise<string | null> {
  try {
    if (input.kind === 'audio') {
      return await transcribeAudio(input.buffer, input.fileName, input.mimeType, settings);
    }
    if (input.kind === 'image') {
      return await describeImage(input.buffer, input.mimeType, settings);
    }
    if (input.kind === 'document') {
      return await extractDocumentText(input.buffer, input.mimeType, input.fileName);
    }
    return null;
  } catch (err: any) {
    console.error('Media understanding failed:', err?.message || err);
    return null;
  }
}

export interface GeneratedSpeech {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

// Text-to-speech for voice-note replies: Groq Orpheus (free) first, then the
// workspace's own OpenAI-compatible TTS where configured.
export async function generateSpeech(text: string, settings: any): Promise<GeneratedSpeech | null> {
  const clean = String(text || '').trim().slice(0, 1200);
  if (!clean) return null;

  interface TtsCandidate extends SpeechCandidate {
    voice: string;
    responseFormat: string;
  }
  const candidates: TtsCandidate[] = [];
  const seen = new Set<string>();
  const push = (c: TtsCandidate) => {
    const key = `${c.baseUrl}|${c.model}|${c.apiKey.slice(0, 6)}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  if (config.groqApiKey) {
    push({ apiKey: config.groqApiKey, baseUrl: 'https://api.groq.com/openai/v1', model: 'canopylabs/orpheus-v1-english', voice: 'troy', responseFormat: 'wav' });
  }
  for (const c of aiProviderChain(settings)) {
    if (c.provider === 'groq') {
      push({ apiKey: c.apiKey, baseUrl: c.baseUrl || 'https://api.groq.com/openai/v1', model: 'canopylabs/orpheus-v1-english', voice: 'troy', responseFormat: 'wav' });
    } else if ((c.provider === 'openai' || c.provider === 'custom') && c.apiKey && c.apiKey !== 'ollama') {
      push({ apiKey: c.apiKey, baseUrl: c.baseUrl || 'https://api.openai.com/v1', model: 'tts-1', voice: 'alloy', responseFormat: 'mp3' });
    }
  }

  for (const candidate of candidates) {
    try {
      const base = candidate.baseUrl.replace(/\/$/, '');
      const res = await axios.post(
        `${base}/audio/speech`,
        { model: candidate.model, input: clean, voice: candidate.voice, response_format: candidate.responseFormat },
        {
          headers: { Authorization: `Bearer ${candidate.apiKey}`, 'Content-Type': 'application/json' },
          responseType: 'arraybuffer',
          timeout: 30_000,
        }
      );
      const buffer = Buffer.from(res.data);
      if (buffer.length > 1000) {
        const isWav = candidate.responseFormat === 'wav';
        return { buffer, mimeType: isWav ? 'audio/wav' : 'audio/mpeg', fileName: isWav ? 'voice-reply.wav' : 'voice-reply.mp3' };
      }
    } catch (err: any) {
      console.error(
        `Speech generation failed (${candidate.model}):`,
        err?.response?.data?.error?.message || err?.message || err
      );
    }
  }
  return null;
}
