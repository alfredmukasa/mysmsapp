import { useEffect, useRef, useState } from 'react';

/** Files dropped anywhere on the page, or pasted, go to `add`. Returns whether files are being dragged over it. */
export function useDrop(add: (files: File[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(add);
  useEffect(() => { latest.current = add; }, [add]);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth += 1; setDragging(true); } };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) latest.current(Array.from(e.dataTransfer.files));
    };
    const paste = (e: ClipboardEvent) => { const files = Array.from(e.clipboardData?.files ?? []); if (files.length) latest.current(files); };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);
  return dragging;
}

/** There is nothing to drop with on a phone. */
export const useTouch = () => useState(() => window.matchMedia?.('(pointer: coarse)').matches ?? false)[0];
