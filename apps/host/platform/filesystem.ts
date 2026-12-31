/** Metadata for individual locked/protected entries must not hide their whole folder.
 * Windows reports EINVAL for some kernel-owned files (for example DumpStack.log.tmp).
 * The directory open itself and all mutation/read errors still propagate unchanged.
 */
export function unavailableDirectoryEntry(error: unknown, id: NodeJS.Platform = process.platform) {
  const code = (error as NodeJS.ErrnoException).code;
  return ['EACCES', 'EPERM', 'EBUSY'].includes(code ?? '') || id === 'win32' && code === 'EINVAL';
}
