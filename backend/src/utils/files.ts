// Files are served from the app origin, so active content (HTML, SVG, scripts)
// must never be uploaded. Only common document and image types are accepted.
const ALLOWED_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp',
  'pdf', 'txt', 'csv', 'rtf',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'zip',
  // Knowledge base media
  'mp4', 'webm', 'mov', 'm4v',
  'mp3', 'wav', 'ogg', 'm4a',
  'json', 'md',
]);

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'application/pdf', 'text/plain', 'text/csv', 'application/rtf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip', 'application/x-zip-compressed',
  // Knowledge base media
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v',
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/mp4', 'audio/aac',
  'application/json', 'text/markdown',
]);

export function uploadExtension(filename: string): string {
  const clean = String(filename || '').split(/[\\/]/).pop() || '';
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

// Returns a friendly error message, or null when the file is safe to store.
export function uploadError(file: { originalname?: string; mimetype?: string } | undefined): string | null {
  if (!file) return 'No file uploaded';
  const ext = uploadExtension(file.originalname || '');
  const mime = String(file.mimetype || '').toLowerCase();
  if (!ext && !mime) return 'The file type could not be checked.';
  if (ext) {
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return 'This file type is not allowed. Upload an image, PDF, Office document, text/CSV file, video, audio or ZIP.';
    }
    return null;
  }
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    return 'This file type is not allowed. Upload an image, PDF, Office document, text/CSV file or ZIP.';
  }
  return null;
}

export default uploadError;
