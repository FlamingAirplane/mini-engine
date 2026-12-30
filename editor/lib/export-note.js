// The words the editor shows after an export, for the sizes of its sound and video.
// Over 20 MB a page is slow to open, so the note says so.

export const WARNING_BYTES = 20 * 1000 * 1000;

export const megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

/** "812 KB" below 100 KB, else "1.5 MB". */
export function soundSize(bytes) {
  return bytes < 1e5 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : megabytes(bytes);
}

/** The status after a complete export: `{ text, warning }`. `unused` is a sentence about spare videos, or ''. */
export function exportNote({ file, bytes, videos, unused = '' }) {
  const sounds = bytes ? ` It holds ${soundSize(bytes)} of sound.` : '';
  if (bytes > WARNING_BYTES) return { text: `Exported ${file}.${sounds} Over 20 MB makes a page that is slow to open.${unused}`, warning: true };
  if (videos > WARNING_BYTES) return { text: `Exported ${file}. It holds ${megabytes(videos)} of video. Over 20 MB makes a page that is slow to open.${unused}`, warning: true };
  return { text: `Exported ${file}. Open it in any browser, even offline.${sounds}${unused}`, warning: Boolean(unused) };
}
