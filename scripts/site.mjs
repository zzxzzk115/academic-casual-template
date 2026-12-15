import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { readFileSync, mkdirSync, copyFileSync, existsSync, rmSync, readdirSync } from 'node:fs';

const root = fileURLToPath(new URL('../', import.meta.url));
const [command = 'dev', ...args] = process.argv.slice(2);
if (!['init', 'dev', 'build', 'preview', 'check'].includes(command)) throw new Error('Use site init|dev|build|preview|check --content <directory> --out <directory>');
const options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--content', '--out', '--port'].includes(args[i]) || !args[i + 1]) throw new Error(`Invalid argument: ${args[i]}`);
  options[args[i].slice(2)] = args[i + 1];
}
if (command === 'init') {
  if (!options.content || options.out || options.port) throw new Error('Use site init --content <empty-directory>');
  const { initContent } = await import('./init-content.mjs');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const repository = pkg.repository.url.match(/github\.com\/([^/]+\/[^/]+?)\.git$/)?.[1];
  const revision = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  console.log(`Created content site: ${initContent(options.content, { templateRoot: root, repository, revision })}`);
  process.exit(0);
}
const env = { ...process.env, SITE_CONTENT_ROOT: resolve(options.content || join(root, 'examples/einstein')), SITE_OUTPUT_ROOT: resolve(options.out || join(root, 'dist')) };
const astroRoot = join(root, 'node_modules/astro');
const astroPackage = JSON.parse(readFileSync(join(astroRoot, 'package.json'), 'utf8'));
const cli = join(astroRoot, typeof astroPackage.bin === 'string' ? astroPackage.bin : astroPackage.bin.astro);
const result = spawnSync(process.execPath, [cli, command, '--root', root, ...(options.port ? ['--port', options.port] : [])], { cwd: root, env, stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status || 1);
if (command === 'build') {
  const licenses = join(env.SITE_OUTPUT_ROOT, 'licenses');
  mkdirSync(licenses, { recursive: true });
  copyFileSync(join(root, 'node_modules/@fortawesome/fontawesome-free/LICENSE.txt'), join(licenses, 'fontawesome-free.txt'));
  const { createIndex } = await import('pagefind');
  const { index } = await createIndex();
  const added = await index.addDirectory({ path: env.SITE_OUTPUT_ROOT, glob: '{index.html,casual/**/*.html,projects/**/*.html,publications/**/*.html,cv/**/*.html,news/**/*.html,featured-posts/**/*.html,repositories/**/*.html}' });
  if (added.errors.length) throw new Error(JSON.stringify(added.errors));
  const pdfPages = await indexPdfs(index, env.SITE_OUTPUT_ROOT);
  const written = await index.writeFiles({ outputPath: join(env.SITE_OUTPUT_ROOT, 'pagefind') });
  if (written.errors.length) throw new Error(JSON.stringify(written.errors));
  console.log(`Search index: ${added.page_count} pages${pdfPages ? ` and ${pdfPages} PDF pages` : ''}`);
  await index.deleteIndex();
}

// With the PDF reader enabled, site search also covers PDF text: every page of every PDF the reader serves becomes a
// search record whose link opens the reader on that page. The list comes from /read/documents.json (written by the
// Astro build, removed here) plus any other /read/?file= links in the built pages, such as PDFs linked from Markdown.
async function indexPdfs(index, out) {
  const manifestPath = join(out, 'read', 'documents.json');
  if (!existsSync(manifestPath)) return 0;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  rmSync(manifestPath);
  const documents = new Map(manifest.documents.map(doc => [doc.file, doc]));
  const pages = [];
  const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const path = join(dir, entry.name); if (entry.isDirectory()) { if (!['pagefind', '_astro', 'assets', 'pdfjs'].includes(entry.name)) walk(path); } else if (entry.name.endsWith('.html')) pages.push(path); } };
  walk(out);
  const generic = new RegExp(`href="${manifest.base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}read/\\?file=([^"#&]+)`, 'g');
  for (const page of pages) for (const [, encoded] of readFileSync(page, 'utf8').matchAll(generic)) {
    const file = decodeURIComponent(encoded);
    if (!documents.has(file)) documents.set(file, { file, url: `${manifest.base}read/?file=${encoded}`, title: file.split('/').pop() });
  }
  if (!documents.size) return 0;
  const pdfjs = await import(pathToFileURL(join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href);
  const cMapUrl = pathToFileURL(join(root, 'node_modules/pdfjs-dist/cmaps/')).href;
  let count = 0;
  for (const doc of documents.values()) {
    const path = join(out, doc.file.replace(/^\//, ''));
    if (!existsSync(path)) { console.warn(`Search index: ${doc.file} not found, skipped`); continue; }
    // A PDF that cannot be read (password-protected, damaged) is skipped with a warning rather than failing the build.
    const task = pdfjs.getDocument({ data: new Uint8Array(readFileSync(path)), cMapUrl, cMapPacked: true, verbosity: 0 });
    const texts = [];
    try {
      const pdf = await task.promise;
      for (let number = 1; number <= pdf.numPages; number++) {
        const { items } = await (await pdf.getPage(number)).getTextContent();
        texts.push(items.map(item => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('').replace(/[ \t]+/g, ' ').trim());
      }
    } catch (error) {
      console.warn(`Search index: ${doc.file} could not be read (${error?.name || 'Error'}: ${error?.message || error}), skipped`);
      continue;
    } finally {
      await task.destroy();
    }
    for (const [i, content] of texts.entries()) {
      if (!content) continue;
      const result = await index.addCustomRecord({ url: `${doc.url}#page=${i + 1}`, content, language: manifest.language, meta: { title: `${doc.title} · p. ${i + 1}` } });
      if (result.errors.length) throw new Error(JSON.stringify(result.errors));
      count++;
    }
  }
  return count;
}
