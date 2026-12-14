import {publications} from '../lib/content';
// The download holds the same Scholar-style citations as the copy buttons, newest first, not the raw source file.
export function GET(){return new Response(publications.map(p=>p.bibtex).join('\n\n')+(publications.length?'\n':''),{headers:{'Content-Type':'application/x-bibtex; charset=utf-8'}});}
