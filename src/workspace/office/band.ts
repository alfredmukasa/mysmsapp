/** The line Excel prints at the top or bottom of every page, such as “&LReport&RPage &P of &N”. */
export type Band = Record<'left' | 'center' | 'right', Array<{ text: string } | { page: 'number' | 'count' }>>;

export function bandOf(code: string | undefined, { file, sheet }: { file: string; sheet: string }): Band | null {
  if (!code) return null;
  const band: Band = { left: [], center: [], right: [] }; let side: keyof Band = 'center';
  const add = (text: string) => { const last = band[side][band[side].length - 1]; if (last && 'text' in last) last.text += text; else band[side].push({ text }); };
  for (const m of code.matchAll(/&(?:"[^"]*"|K[0-9A-F]{6}|K\d\d[+-]\d{3}|\d{1,3}|[A-Z&])|[^&]+|&/gi)) {
    const t = m[0];
    if (t === '&&' || t === '&') add('&'); else if (!t.startsWith('&')) add(t);
    else if (/^&[lcr]$/i.test(t)) side = ({ l: 'left', c: 'center', r: 'right' } as const)[t[1].toLowerCase() as 'l'];
    else if (/^&p$/i.test(t)) band[side].push({ page: 'number' }); else if (/^&n$/i.test(t)) band[side].push({ page: 'count' });
    else if (/^&f$/i.test(t)) add(file); else if (/^&a$/i.test(t)) add(sheet);
    else if (/^&[dt]$/i.test(t)) add(t[1].toLowerCase() === 'd' ? new Date().toLocaleDateString() : new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    // The other codes set letters and sizes, which a page line of its own does not need.
  }
  return Object.values(band).some((b) => b.some((p) => 'page' in p || p.text.trim())) ? band : null;
}
