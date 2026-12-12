/**
 * Writes text to the clipboard. Returns false when the browser refuses (insecure origin, denied
 * permission, no API) so the caller can offer the text for manual selection instead.
 */
export async function copyText(text: string): Promise<boolean> {
  if (!window.isSecureContext || !('clipboard' in navigator)) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
