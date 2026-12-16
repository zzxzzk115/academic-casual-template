import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join, relative, sep } from 'node:path';
import { parse } from 'yaml';
import matter from 'gray-matter';
import bibtex from 'bibtex-parse-js';
import { z } from 'zod';
import { modes, configSchema, entrySchema, profileSchema, cvSchema, nowSchema, homeSchema, type Home, type Mode, type Entry, type Publication, type Route } from './schema';
export * from './schema';

export const contentRoot = resolve(process.env.SITE_CONTENT_ROOT || './examples/einstein');

export function safeFile(root: string, file: string) {
  const target = resolve(root, file);
  const rel = relative(root, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || resolve(target) === resolve(root)) throw new Error(`Path escapes content directory: ${file}`);
  return target;
}
function yaml(file: string) { return parse(readFileSync(safeFile(contentRoot, file), 'utf8')); }
export function entriesIn(folder: string, kind: string): Entry[] {
  const dir = safeFile(contentRoot, `content/${folder}`);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith('.md')).map(file => {
    const parsed = matter(readFileSync(join(dir, file), 'utf8'));
    if ('featured' in parsed.data) throw new Error(`Replace featured with home metadata: ${file}`);
    return { ...entrySchema.parse(parsed.data), body: parsed.content, kind };
  }).sort((a,b) => a.order - b.order || a.id.localeCompare(b.id));
}
export const config = configSchema.parse(yaml('site.config.yaml'));
export const cvDownloads = typeof config.identity.cv==='string'?[{label:'CV',href:config.identity.cv,lang:undefined}]:config.identity.cv??[];
if (!/^\/(?:[\w-]+\/)*$/.test(config.site.base)) throw new Error('site.base must begin and end with /');
export const profile = profileSchema.parse(yaml('content/profile.yaml'));
export const biography = existsSync(safeFile(contentRoot,'content/about.md')) ? readFileSync(safeFile(contentRoot,'content/about.md'),'utf8') : '';
export const cv = cvSchema.parse(yaml('content/cv.yaml'));
export const repositories = z.array(z.string().regex(/^[\w.-]+\/[\w.-]+$/)).parse(yaml('content/repositories.yaml'));
export const projects = entriesIn('projects', 'project');
export const posts = entriesIn('posts', 'post').sort((a,b) => (b.date || '').localeCompare(a.date || ''));
export const news = entriesIn('news', 'news').sort((a,b) => (b.date || '').localeCompare(a.date || ''));
export const now = existsSync(safeFile(contentRoot, 'content/now.yaml')) ? nowSchema.parse(yaml('content/now.yaml')) : nowSchema.parse({});
export const nowGroupLabels = { workingOn: 'Working on', exploring: 'Exploring', upNext: 'Up next' } as const;
export function homePlacement(home: Home, mode: Mode) {
  const setting = typeof home === 'boolean' ? home : home[mode];
  return !setting ? undefined : typeof setting === 'boolean' ? {order:100,hero:false} : setting;
}
export function homeEntries<T extends {home:Home;modes?:Mode[]}>(entries: T[], mode: Mode): T[] {
  return entries.filter(entry => (!entry.modes || entry.modes.includes(mode)) && !!homePlacement(entry.home, mode))
    .sort((a,b) => homePlacement(a.home,mode)!.order - homePlacement(b.home,mode)!.order);
}
export function homeProjects(mode: Mode) {
  return homeEntries(projects, mode);
}
export function homeHero(mode: Mode) {
  const available = homeProjects(mode);
  return available.find(project => homePlacement(project.home,mode)?.hero) || available[0];
}
export function nowGroups(mode: Mode) {
  return (Object.keys(nowGroupLabels) as (keyof typeof nowGroupLabels)[]).map(key => ({
    key, label: nowGroupLabels[key], items: now[key].filter(item => item.modes.includes(mode)).map(item => {
      const project = projects.find(project => project.id === item.projectId);
      return {...item, title: item.title || project?.title, href: item.href || project?.legacyPath};
    }),
  })).filter(group => group.items.length);
}
export function homeSections(mode: Mode) {
  return config.modes[mode].sections.filter(section =>
    section === 'now' ? nowGroups(mode).length > 0 :
    section === 'news' ? homeEntries(news, mode).length > 0 :
    section === 'writing' ? homeEntries(posts, mode).length > 0 || !!config.blog :
    section === 'projects' ? homeProjects(mode).length > 0 :
    section === 'publications' ? homePublications(mode).length > 0 : true);
}
const bibFile = safeFile(contentRoot, 'content/publications.bib');
export const bibliography = existsSync(bibFile) ? readFileSync(bibFile, 'utf8').replace(/^---\s*\n---\s*\n/, '') : '';
// The site owner's name (identity.name and identity.aliases) is marked in author lists. Case, spaces and periods are
// removed before comparing, so "JR Smith", "J.R. Smith" and "J. R. Smith" match each other; "Zhang, K." still does not
// match "Kexuan Zhang" (add it to identity.aliases if needed).
const nameKey = (name: string) => name.toLowerCase().replace(/[.\s]+/g, '');
const ownNames = new Set([config.identity.name, ...config.identity.aliases].map(nameKey));
const clean = (text = '') => text.replace(/[{}]/g, '').replace(/\\([&%$#_])/g, '$1');
// Exported BibTeX (copy button and /publications.bib) follows Google Scholar's citation format: only the citation
// fields, in Scholar's order, written as key={value}. Presentation fields (abstract, pdf, preview, home, ...) stay in
// content/publications.bib for the site but are not part of the citation.
const citationFields = ['title','author','journal','booktitle','school','institution','volume','number','pages','year','organization','publisher'];
export const citationBibtex = (type: string, key: string, tags: Record<string,string>) =>
  `@${type.toLowerCase()}{${key},\n${citationFields.filter(k => tags[k]).map(k => `  ${k}={${tags[k]}}`).join(',\n')}\n}`;
// links = {[Code](https://...) [Supplementary](supplementary.pdf)}: extra labelled links on a paper, written as Markdown
// links (balanced parentheses allowed in the target). A bare filename lives under /assets/pdf/, like `pdf`.
function publicationLinks(value = '') {
  const links: {label: string; href: string}[] = [];
  for (const match of value.matchAll(/\[([^\]]+)\]\(/g)) {
    let depth = 1, i = match.index! + match[0].length;
    const from = i;
    for (; i < value.length && depth; i++) if (value[i] === '(') depth++; else if (value[i] === ')') depth--;
    const target = value.slice(from, i - 1).trim();
    if (depth || !target || /\s/.test(target)) continue;
    links.push({ label: clean(match[1]), href: target.startsWith('/') || /^https?:/.test(target) ? target : `/assets/pdf/${target}` });
  }
  return links;
}
// project = {https://...}: the paper's project page (an http(s) URL or a site path). The card's title and preview open
// it instead of the paper, and it is listed as "Project page" after "Read paper".
function projectPage(value: string | undefined, key: string) {
  if (value === undefined) return undefined;
  const target = clean(value).trim();
  if (!/^https?:\/\/[^\s/]+\S*$/.test(target) && !/^\/(?!\/)\S*$/.test(target)) throw new Error(`Publication ${key}: project must be an http(s) URL or a site path starting with /, got "${target}".`);
  return target;
}
export const publications: Publication[] = bibtex.toJSON(bibliography).filter(p => p.citationKey).map(p => {
  const t = p.entryTags;
  if ('selected' in t) throw new Error(`Replace selected with home metadata: ${p.citationKey}`);
  const pdf = t.pdf ? (t.pdf.startsWith('/') || /^https?:/.test(t.pdf) ? t.pdf : `/assets/pdf/${t.pdf}`) : undefined;
  return { home: homeSchema.parse(parse(t.home ?? 'false')), id: p.citationKey, title: clean(t.title), authors: clean(t.author).split(' and ').map(name=>{const parts=name.split(', ');const shown=parts.length===2?`${parts[1]} ${parts[0]}`:name;return {name:shown,self:ownNames.has(nameKey(shown))};}), year: t.year, venue: clean(t.journal || t.booktitle || ''), abstract: clean(t.abstract), doi: t.doi, doiPending: t.doi_pending === 'true' || undefined, pdf, preview: t.preview ? `/assets/img/publication_preview/${t.preview}` : undefined, venueUrl:t.journal_url,abbr:t.abbr,volume:t.volume,number:t.number,pages:t.pages?.replace(/--/g,'–'),url:t.url,cnki:t.cnki,links:publicationLinks(t.links),project:projectPage(t.project,p.citationKey),gbt:clean(t.gbt),date:t.date,bibtex: citationBibtex(p.entryType, p.citationKey, t) };
}).map(p => ({ ...p, author: p.authors.map(a => a.name).join(', ') })).sort((a,b) => b.year.localeCompare(a.year));

// DOIs the publisher has assigned but not registered yet (doi_pending = {true}) link to /doi/, which forwards to
// doi.org as soon as the DOI resolves and explains the wait until then.
export const doiHref = (p: Publication) => p.doiPending ? href(`/doi/?doi=${encodeURIComponent(p.doi!)}`) : `https://doi.org/${p.doi}`;
// With pdfReader (or its older alias publications.reader) enabled, PDFs hosted on the site open in the built-in
// reader, which fetches only the byte ranges of the pages being viewed. Papers get their own page at /read/<key>/;
// any other site PDF (CVs, project files, Markdown links) opens in /read/?file=<path>. External PDFs keep direct links.
export const readerEnabled = config.pdfReader || config.publications.reader;
export const readerPublications = readerEnabled ? publications.filter(p => p.pdf?.startsWith('/')) : [];
export const paperHref = (p: Publication) => readerPublications.includes(p) ? href(`/read/${p.id}/`) : href(p.pdf!);
// Where a publication card's title and preview lead: the project page, else the paper (PDF or reader), else the DOI,
// else the publisher page.
export const publicationHref = (p: Publication) => p.project ? linkHref(p.project) : p.pdf ? paperHref(p) : p.doi ? doiHref(p) : p.url;
const sitePdf = (path: string) => path.startsWith('/') && !path.startsWith('//') && /\.pdf$/i.test(path.split(/[?#]/, 1)[0]);
// The file a local link points to, as a plain path: a link may arrive percent-encoded (Markdown encodes spaces and
// non-ASCII names) or not, so decode valid escapes once and keep a path with a literal % as written.
const pdfFile = (path: string) => { const file = path.split(/[?#]/, 1)[0]; try { return decodeURI(file); } catch { return file; } };
// Link target for a local path: site PDFs go to the reader when it is enabled, everything else is unchanged.
export function linkHref(path: string, mode?: Mode): string {
  if (!readerEnabled || !sitePdf(path)) return href(path, mode);
  const file = pdfFile(path);
  const paper = readerPublications.find(p => pdfFile(p.pdf!) === file);
  const hash = path.includes('#') ? path.slice(path.indexOf('#')) : '';
  return paper ? `${href(`/read/${paper.id}/`)}${hash}` : `${href('/read/')}?file=${encodeURIComponent(file).replace(/%2F/g, '/')}${hash}`;
}
// Titles the generic reader shows for PDFs the site links to (keyed by plain path); other files show their file name.
// The first label given for a file wins (the same file may be linked twice, e.g. with #page=N).
export const readerTitles: Record<string, string> = readerEnabled ? Object.fromEntries(([
  ...cvDownloads.filter(doc => sitePdf(doc.href)).map(doc => [pdfFile(doc.href), doc.label]),
  ...projects.flatMap(p => p.links.filter(link => sitePdf(link.href)).map(link => [pdfFile(link.href), `${p.title} — ${link.label}`])),
  ...publications.flatMap(p => p.links.filter(link => sitePdf(link.href)).map(link => [pdfFile(link.href), `${p.title} — ${link.label}`])),
] as [string, string][]).reverse()) : {};
export const pendingDois = Object.fromEntries(publications.filter(p => p.doi && p.doiPending).map(p => [p.doi!.toLowerCase(), { id: p.id, title: p.title, pdf: p.pdf ? paperHref(p) : undefined }]));

export function homePublications(mode: Mode='academic') {
  return homeEntries(publications,mode);
}

export function href(path: string, mode?: Mode): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  const withBase = `${config.site.base.replace(/\/$/, '')}${path}`;
  const pathname=path.split(/[?#]/,1)[0];
  if(mode!=='casual'||pathname.startsWith('/casual/')||pathname.startsWith('/assets/')||pathname.startsWith('/blog/')||pathname==='/')return withBase;
  const url=new URL(withBase,'https://local.invalid');
  url.searchParams.set('mode','casual');
  return `${url.pathname}${url.search}${url.hash}`;
}
export const dateLabel = (date?: string) => date ? new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Europe/London' }).format(new Date(date)) : '';
export const yearLabel = (date: string) => new Date(date).getUTCFullYear().toString();
export const sectionLabels: Record<string,string> = { research:'Research', now:'Now', news:'News', publications:'Publications', projects:'Projects', cv:'Experience', writing:'Posts', interests:'Interests', about:'About', contact:'Contact', ...config.sectionLabels };

export const routes: Route[] = [
  { path:'/projects/', title:config.sectionLabels.projects||'Projects', kind:'projects', description:'Selected work and research.' },
  { path:'/publications/', title:'Publications', kind:'publications' },
  { path:'/cv/', title:'Curriculum vitae', kind:'cv' },
  { path:'/news/', title:'News & milestones', kind:'list', entries:news },
  { path:'/featured-posts/', title:'Featured posts', kind:'list', entries:posts },
  { path:'/repositories/', title:'Open source', kind:'repositories' },
  ...[...projects,...posts,...news].map(entry => ({ path:entry.legacyPath, title:entry.title, description:entry.description, kind:'entry', entry })),
];
for (const year of new Set(posts.map(p => yearLabel(p.date!)))) routes.push({path:`/featured-posts/${year}/`, title:year, kind:'list',entries:posts.filter(p=>yearLabel(p.date!)===year)});
for (const [kind, values] of [['tag', new Set(posts.flatMap(p=>p.tags))], ['category',new Set(posts.flatMap(p=>p.categories.length?p.categories:[p.category]))]] as const) {
  for(const value of values) routes.push({path:`/featured-posts/${kind}/${value.toLowerCase().replace(/\s+/g,'-')}/`,title:value,kind:'list',entries:posts.filter(p=>kind==='tag'?p.tags.includes(value):(p.categories.length?p.categories:[p.category]).includes(value))});
}
export function validateContent() {
  const ids = new Set<string>(); const paths = new Set<string>();
  for (const entry of [...projects,...posts,...news]) {
    if (ids.has(entry.id)) throw new Error(`Duplicate content ID: ${entry.id}`);
    ids.add(entry.id);
    if (entry.date && !Number.isFinite(Date.parse(entry.date))) throw new Error(`Invalid date: ${entry.id}`);
  }
  for (const route of routes) { if (paths.has(route.path)) throw new Error(`Duplicate route: ${route.path}`); paths.add(route.path); }
  for (const entry of [...projects,...posts,...news,...publications]) {
    for (const mode of modes) {
      const placement=homePlacement(entry.home,mode);
      if (!placement) continue;
      if (typeof entry.home !== 'boolean' && 'modes' in entry && !entry.modes.includes(mode)) throw new Error(`Home metadata for ${entry.id} is unavailable in ${mode}`);
      if (placement.hero && !('kind' in entry && entry.kind==='project')) throw new Error(`Only projects can be home heroes: ${entry.id}`);
    }
  }
  for (const mode of modes) {
    if (mode==='academic' && homeProjects(mode).some(project=>homePlacement(project.home,mode)?.hero)) throw new Error('Home heroes are only supported in casual');
    if (homeProjects(mode).filter(project=>homePlacement(project.home,mode)?.hero).length>1) throw new Error(`Multiple home heroes in ${mode}`);
  }
  for (const key of Object.keys(nowGroupLabels) as (keyof typeof nowGroupLabels)[]) for (const item of now[key]) {
    if (!item.projectId) continue;
    const project = projects.find(project => project.id === item.projectId);
    if (!project) throw new Error(`Unknown now project: ${item.projectId}`);
    if (item.modes.some(mode => !project.modes.includes(mode))) throw new Error(`Now project ${item.projectId} is unavailable in a requested mode`);
  }
  const resources = [config.site.favicon,config.banner?.image,config.identity.photo,...modes.map(mode=>config.modes[mode].photo),...cvDownloads.map(doc=>doc.href),...projects.map(p=>p.image),...publications.flatMap(p=>[p.pdf,p.preview,...p.links.map(link=>pdfFile(link.href)).filter(file=>file.startsWith('/')&&/\.[A-Za-z0-9]+$/.test(file))])].filter(Boolean) as string[];
  for (const resource of resources) if (resource.startsWith('/') && !existsSync(safeFile(contentRoot, `public${resource}`))) throw new Error(`Missing resource: ${resource}`);
  for (const pub of publications) if (!pub.title || !pub.author || !pub.year) throw new Error(`Incomplete publication: ${pub.id}`);
}
validateContent();

export type FeedItem = { id:string; url:string; title:string; summary?:string; date_published?:string };
export async function loadBlog(): Promise<FeedItem[]> {
  if(!config.blog) return [];
  const feedSchema = z.object({ items:z.array(z.object({ id:z.string(),url:z.url(),title:z.string(),summary:z.string().optional(),date_published:z.string().optional() })) });
  if(config.blog.feedUrl && !process.env.SITE_OFFLINE) {
    try { const response=await fetch(config.blog.feedUrl,{signal:AbortSignal.timeout(5000)}); if(!response.ok)throw new Error(String(response.status));return feedSchema.parse(await response.json()).items; }
    catch { console.warn('Blog feed unavailable; using the saved content snapshot.'); }
  }
  if(config.blog.snapshot) return feedSchema.parse(JSON.parse(readFileSync(safeFile(contentRoot,config.blog.snapshot),'utf8'))).items;
  return [];
}
