import 'server-only';

import { defaultRecordingBytes, maxRecordingBytes } from './recordings';

export function recordingSizeLimit() {
  const raw = process.env.TUTOR_RECORDING_MAX_MIB;
  if (!raw || !/^\d{1,3}$/.test(raw)) return defaultRecordingBytes;
  const bytes = Number(raw) * 1024 * 1024;
  return bytes > 0 && bytes <= maxRecordingBytes ? bytes : defaultRecordingBytes;
}

export function recordingUploadEndpoint(apiUrl: string) {
  const endpoint = new URL(apiUrl);
  if (/^[a-z]{20}\.supabase\.co$/.test(endpoint.hostname)) {
    endpoint.hostname = endpoint.hostname.replace('.supabase.co', '.storage.supabase.co');
  }
  return new URL('/storage/v1/upload/resumable', endpoint).toString();
}
