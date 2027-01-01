import { useEffect } from 'react';

const HOME = 'Stationarry | Digital Toolkit';
/** Names the tab and describes the page for search engines while this page is open. */
export function usePageTitle(title: string, description = '') {
  useEffect(() => {
    document.title = title ? `${title} | Stationarry` : HOME;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (description && !meta) { meta = Object.assign(document.createElement('meta'), { name: 'description' }); document.head.append(meta); }
    if (meta) meta.content = description;
    return () => { document.title = HOME; if (meta) meta.content = ''; };
  }, [title, description]);
}
