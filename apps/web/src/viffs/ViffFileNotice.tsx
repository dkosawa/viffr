import type { ViewerProps } from '../extensions/types.ts';

/** The `.viff` file handler's view. Viff folders open in the Viff viewer; this only shows for a regular file so named. */
export default function ViffFileNotice({ file }: ViewerProps) {
  return <div className="saved-window-placeholder"><p>{file.name} is a file, not a viff folder.</p><small>A viff is a folder whose name ends in .viff. Choose another viewer with Open with.</small></div>;
}
