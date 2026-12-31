/** "1.2 MB", "340 KB". A MB is 1024 x 1024 bytes, as in docs/domain.md. */
export function formatSize(bytes: number): string {
  const kb = Math.max(1, Math.round(bytes / 1024))
  return kb < 1024 ? `${String(kb)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`
}
