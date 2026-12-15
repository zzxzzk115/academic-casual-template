// Data files PDF.js loads on demand (CMaps, standard fonts, image decoders), served from the site so the reader
// works without a CDN. Built only when publications.reader is enabled.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readerPublications } from '../../lib/content';

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const folders = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];

export function getStaticPaths() {
  if (!readerPublications.length) return [];
  return folders.flatMap(folder => readdirSync(join(root, folder), { withFileTypes: true })
    .filter(entry => entry.isFile() && !/^(LICENSE|README)/i.test(entry.name))
    .map(entry => ({ params: { file: `${folder}/${entry.name}` } })));
}

export function GET({ params }: { params: { file: string } }) {
  return new Response(readFileSync(join(root, params.file)));
}
