// Build-time list of the PDFs the built-in reader serves, for site search: scripts/site.mjs reads it after the
// Astro build, indexes each PDF page by page so results open the reader on that page, then deletes the file.
import { config, href, linkHref, readerEnabled, readerPublications, readerTitles } from '../../lib/content';

const decodeFile = (file: string) => { try { return decodeURI(file); } catch { return file; } };

export function GET() {
  const documents = readerEnabled ? [
    ...readerPublications.map(p => ({ file: decodeFile(p.pdf!), url: href(`/read/${p.id}/`), title: p.title })),
    ...Object.entries(readerTitles).map(([file, title]) => ({ file, url: linkHref(file), title })),
  ] : [];
  return new Response(JSON.stringify({ base: href('/'), language: config.site.language, documents }), { headers: { 'Content-Type': 'application/json' } });
}
