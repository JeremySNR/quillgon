import fs from 'node:fs';
import path from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fromYaml, hashValue } from '../util.js';
import { parsers, paths } from '../project.js';
import { Book, Structure } from '../schemas/index.js';
import { assertBranch } from '../git.js';
import type { GraphStore } from '../store.js';
import type { PairInput } from '../agents/adaptive.js';
import { layoutScreenplay, type ScriptScene } from '../screenplay.js';

/** One anonymous pair of linked sequences per reader. The pages travel together,
 * so a reader can follow a change and its consequences in a single version. */
export interface ReadingPair {
  heading: string;
  original: string;
  revision: string;
  contextBefore?: string;
  contextAfter?: string;
}

const Choice = z.enum(['A', 'B', 'tie', 'neither']);
const Recall = z.object({
  phase: z.literal('recall'), reader: z.string().uuid(), memory: z.string().trim().min(1),
  recommend: z.enum(['A', 'B', 'Both', 'Neither', 'Unsure']),
});
const Response = z.object({
  reader: z.string().uuid(),
  preference: Choice,
  why: z.string().trim().min(1),
  attention: z.string().trim().min(1),
  protect: z.string().trim().min(1),
  problems: z.string().trim().min(1),
});
const Key = z.array(z.object({ reader: z.string().uuid(), revision: z.enum(['A', 'B']) })).length(5);
const Coding = z.record(z.string(), z.object({ noticed: z.boolean().nullable(), seriousNewError: z.boolean().nullable() }));

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const prose = (s: string) => s.trim().split(/\n\s*\n/).map((p) => `<p>${escape(p)}</p>`).join('\n');

interface ReadingSection {
  heading: string;
  text: string;
  before?: string;
  after?: string;
  script?: boolean;
}

interface Copies {
  original: ReadingSection[];
  revision: ReadingSection[];
}

function ballot(reader: string, a: ReadingSection[], b: ReadingSection[]) {
  const version = (pages: ReadingSection[]) => pages.map((page) => `<section>
<h3>${escape(page.heading)}</h3>
${page.before ? `<aside>On the previous page${prose(page.before)}</aside>` : ''}
${page.script ? `<pre>${escape(page.text)}</pre>` : prose(page.text)}
${page.after ? `<aside>On the next page${prose(page.after)}</aside>` : ''}
</section>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Two readings</title>
<style>
*{box-sizing:border-box}body{background:#f9f7f1;color:#252b27;margin:auto;max-width:45rem;padding:2rem 1.4rem;font:18px/1.63 Georgia,serif}
h1{font-weight:normal;font-size:2.5rem;margin:0}nav,small,aside,form,summary{font:16px/1.5 system-ui,sans-serif}
nav{position:sticky;top:0;display:flex;gap:1.5rem;background:#f9f7f1;padding:1rem 0;border-bottom:1px solid #9eafa6}
a,summary{color:#235440}summary{cursor:pointer;padding:.8rem 0}section,form,details{scroll-margin-top:5rem;border-top:1px solid #ced7ce}
section pre{font:clamp(10px,2.32vw,16px)/1.17 "Courier New",Courier,monospace;overflow:auto;padding:1rem .2rem;white-space:pre}section{break-inside:avoid}section p{margin:.55em 0}aside{background:#e9eee6;padding:1em;color:#384d41;margin:1em 0}aside p{font:17px/1.5 Georgia,serif}
label,fieldset{display:block;margin:1.3rem 0}fieldset label{display:inline;padding-right:1.5rem}
textarea{display:block;width:100%;margin-top:.4em;border:1px solid #778b81;border-radius:5px;padding:.7rem;font:inherit}
button{background:#205441;color:white;border:0;border-radius:5px;padding:.8rem 1.2rem;font:inherit;cursor:pointer}
</style></head><body>
<small>PRIVATE READING COPY</small><h1>Two readings</h1>
<p>Read A as a sequence, then B. Some passages may be the same. Read at your own pace. We want your first reaction in your own words.</p>
<nav><a href="#a">Reading A</a><a href="#b">Reading B</a><a href="#answer">Your response</a></nav>
<details id="a" open><summary>Reading A</summary>${version(a)}</details>
<details id="b"><summary>Reading B</summary>${version(b)}</details>
<form id="answer"><h2>Your response</h2>
<label>What stayed with you? What made a difference between the two readings, if anything?<textarea name="why" rows="4" required></textarea></label>
<label>Where did you feel pulled along or start to lose interest?<textarea name="attention" rows="3" required></textarea></label>
<label>Which lines or moments would you fight to keep?<textarea name="protect" rows="3" required></textarea></label>
<label>Did anything stop making sense? If so, give the version and place.<textarea name="problems" rows="3" required></textarea></label>
<fieldset><legend>Which version would you rather keep reading?</legend>
<label><input type="radio" name="preference" value="A" required> A</label>
<label><input type="radio" name="preference" value="B"> B</label>
<label><input type="radio" name="preference" value="tie"> No preference</label>
<label><input type="radio" name="preference" value="neither"> Neither holds my interest</label></fieldset>
<p>This file works offline. Your answers stay here until you download them. Return the downloaded file privately to the organiser.</p>
<button type="submit">Download response</button><p id="result" role="status"></p></form>
<script>
for(const id of ['a','b'])document.querySelector('a[href="#'+id+'"]').onclick=()=>{document.getElementById(id).open=true};
document.querySelector('form').onsubmit=function(e){
 e.preventDefault();
 const data=Object.fromEntries(new FormData(this));data.reader='${reader}';
 const result=document.getElementById('result');
 if(Object.values(data).some(v=>!v.trim())){result.innerText='Please fill in each answer.';return}
 const link=document.createElement('a');
 link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
 link.download='response-'+data.reader+'.json';link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),2000);
 result.innerText='Check your downloads for the response file.';
};
</script></body></html>`;
}

export function makeReadingPanel(pages: ReadingPair[]) {
  if (!pages.length || pages.some((p) => !p.original.trim() || !p.revision.trim())) throw new Error('A comparison needs complete pairs of pages');
  const side = (key: keyof Copies) => pages.map((p) => ({
    heading: p.heading, text: p[key], before: p.contextBefore, after: p.contextAfter,
  }));
  return assignReaders({ original: side('original'), revision: side('revision') });
}

function assignReaders({ original, revision }: Copies) {
  // Counterbalance order. For an odd panel, randomly choose which side has the extra reader.
  const order = [true, true, false, false, !!randomInt(2)];
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order.map((first) => {
    const reader = randomUUID();
    const html = first ? ballot(reader, revision, original) : ballot(reader, original, revision);
    return { reader, revision: first ? 'A' as const : 'B' as const, html };
  });
}

export function saveReadingPanel(dir: string, pages: ReadingPair[], objectives: string[]) {
  writePanel(dir, makeReadingPanel(pages), hashValue(pages), objectives);
}

/** Enough of a work to print or compare it. A saved branch is never
 * checked out, nor do we read its private notes, style or other reports. */
export interface ReadingWork {
  book: Pick<Book, 'kind' | 'stage' | 'adaptive'>;
  structure: Structure;
  scenes: ReadonlyMap<string, { prose: { body: string } | null }>;
}

export async function savedReading(store: GraphStore, branch: string) {
  assertBranch(branch);
  const { all, current } = await store.repo.branches();
  if (!all.includes(branch) || branch === current) throw new Error('Choose another local version of this work.');
  const hash = (await store.repo.git.revparse(['refs/heads/' + branch])).trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw new Error('This saved version is unavailable.');
  const read = async (file: string) => {
    const contents = await store.repo.readAt(hash, file);
    if (contents === null) throw new Error('Missing ' + file + ' in the saved version.');
    return contents;
  };
  const { kind, stage, adaptive } = Book.parse(fromYaml(await read(paths.book)));
  if (kind !== store.book.kind || (kind !== 'novel' && kind !== 'screenplay')) {
    throw new Error('Choose two works of fiction or two screenplays.');
  }
  const structure = Structure.parse(fromYaml(await read(paths.structure)));
  const scenes = new Map<string, { prose: { body: string } }>();
  const ids = structure.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));
  for (const id of ids) {
    const { body } = parsers.prose(await read(paths.prose(id)));
    scenes.set(id, { prose: { body } });
  }
  const work = { hash, book: { kind, stage, adaptive }, structure, scenes };
  completeSections(work, 'saved');
  return work;
}

/** Anonymous copies contain only the printed work. Plan labels, cast
 * notes, source metadata and branch names stay out of both readings. */
function completeSections(project: ReadingWork, side: string): ReadingSection[] {
  // Direct books only add a chapter to the graph once it is written. A
  // paused book can therefore have text in every scene without an ending.
  if (project.book.adaptive?.form && project.book.stage !== 'complete') {
    throw new Error('The ' + side + ' direct draft is unfinished. Resume it before comparing complete books.');
  }
  const chapters = project.structure.acts.flatMap((a) => a.chapters);
  if (!chapters.length) throw new Error(`The ${side} book has no chapters.`);
  const seen = new Set<string>();
  const script: ScriptScene[] = [];
  const proseSections = chapters.map((chapter, i) => {
    if (!chapter.scenes.length) throw new Error(`The ${side} book has an empty chapter (${i + 1}).`);
    const scenes = chapter.scenes.map((id) => {
      if (seen.has(id)) throw new Error(`Scene ${id} appears twice in the ${side} book.`);
      seen.add(id);
      const body = project.scenes.get(id)?.prose?.body.trim();
      if (!body) throw new Error(`Missing prose for ${id} in the ${side} book.`);
      script.push({ id, body });
      return body;
    });
    return { heading: `Chapter ${i + 1}`, text: scenes.join('\n\n* * *\n\n') };
  });
  if (project.book.kind !== 'screenplay') return proseSections;
  const { pages } = layoutScreenplay(script);
  if (!pages.length) throw new Error('No printable pages in this film.');
  const printed = new Set(pages.flat().map((line) => line.scene));
  if ([...seen].some((id) => !printed.has(id))) throw new Error('A scene has no printable screenplay content.');
  return pages.map((page, i) => {
    const rows: string[] = [];
    for (const line of page) {
      while (rows.length < line.row) rows.push('');
      rows.push(' '.repeat(line.col) + line.text);
    }
    return { heading: 'Page ' + (i + 1), text: rows.join('\n'), script: true };
  });
}

function wholeCopies(original: ReadingWork, revision: ReadingWork) {
  if (original.book.kind !== revision.book.kind) throw new Error('Compare two works in the same form.');
  const copies = { original: completeSections(original, 'original'), revision: completeSections(revision, 'second') };
  const fingerprint = (s: ReadingSection[]) => hashValue(s.map(({ text }) => text.replace(/\r\n?/g, '\n')));
  if (fingerprint(copies.original) === fingerprint(copies.revision)) throw new Error('These two books have identical reading copies.');
  return copies;
}

/** The machine judge gets the same complete pages a human sees. There
 * is no fallback to excerpts if the pair exceeds a model context. */
export function wholeWorkPair(original: ReadingWork, revision: ReadingWork): PairInput {
  if (original.book.kind !== 'novel' && original.book.kind !== 'screenplay') {
    throw new Error('Automatic whole-work comparisons are limited to fiction and screenplays.');
  }
  const copies = wholeCopies(original, revision);
  const text = (sections: ReadingSection[]) => sections.map((s) => s.heading + '\n\n' + s.text).join('\n\n');
  return { kind: original.book.kind, purpose: 'benchmark', before: '', a: text(copies.original), b: text(copies.revision) };
}

export function saveWholeBookPanel(dir: string, original: ReadingWork, revision: ReadingWork, objectives: string[]) {
  const copies = wholeCopies(original, revision);
  writePanel(dir, assignReaders(copies), hashValue(copies), objectives);
}

function recall(reader: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>A day later</title>
<style>body{margin:auto;max-width:41rem;background:#f9f7f1;color:#252b27;padding:2rem;font:17px/1.5 system-ui,sans-serif}
h1{font:36px Georgia,serif}label{display:block;margin:1rem 0}textarea,select,button{font:inherit;box-sizing:border-box;padding:.5rem}
textarea{display:block;width:100%}button{background:#205441;color:white;border:0;border-radius:5px;cursor:pointer}</style></head>
<body><h1>A day later</h1><p>Before looking at either reading again, take a minute to recall it. Uncertainty is useful.</p>
<form><label>What do you remember? Include the reading letter only if you’re sure.
<textarea required name="memory" rows="6"></textarea></label>
<label>Which would you recommend to someone else?
<select required name="recommend"><option value="">Choose</option><option>A</option><option>B</option><option>Both</option><option>Neither</option><option>Unsure</option></select></label>
<p>This form stays on your device. Send the downloaded file privately to the organiser.</p>
<button type="submit">Download response</button><p id="result" role="status"></p></form>
<script>document.querySelector('form').onsubmit=function(e){
e.preventDefault();
const data=Object.fromEntries(new FormData(this));data.reader='${reader}';data.phase='recall';
if(!data.memory.trim()){document.getElementById('result').innerText='Please fill in your answer.';return}
const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
link.download='recall-'+data.reader+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
document.getElementById('result').innerText='Check your downloads for the response file.';
};</script></body></html>`;
}

function writePanel(dir: string, panel: ReturnType<typeof makeReadingPanel>, pages: string, objectives: string[]) {
  // Never replace existing answers, or mix another round's codebook into this one.
  fs.mkdirSync(dir, { mode: 0o700 });
  for (const sub of ['readers', 'recall', 'responses', 'private']) fs.mkdirSync(path.join(dir, sub), { mode: 0o700 });
  const write = (name: string, content: string) => fs.writeFileSync(path.join(dir, name), content, { mode: 0o600, flag: 'wx' });
  panel.forEach((item, i) => write(`readers/reader-${i + 1}.html`, item.html));
  panel.forEach((item, i) => write(`recall/reader-${i + 1}.html`, recall(item.reader)));
  write('private/key.json', JSON.stringify(panel.map(({ reader, revision }) => ({ reader, revision })), null, 2));
  write('private/criteria.json', JSON.stringify({ pages, objectives }, null, 2));
  write('private/coding.json', JSON.stringify(Object.fromEntries(panel.map(({ reader }) => [reader, { noticed: null, seriousNewError: null }])), null, 2));
  write('README.txt', [
    'Give each reader a different HTML file from readers. Keep the private folder to yourself.',
    'A day later, give the same reader the matching file in recall. Ask them to answer before rereading.',
    'The second form is optional. Put both types of responses in responses. Score preferences and later recommendations separately.',
    'Put the returned response files in responses. Before opening the key, compare unprompted reasons with private/criteria.json.',
    'In private/coding.json mark noticed true only when the reader independently identifies an intended improvement.',
    'Check reported problems against the pages. Mark seriousNewError true only for a verified serious regression.',
    'Use true or false for both fields. Leave unsettled judgements null. Then run quillgon edit score with this folder.',
    'Advance only if four of five prefer the revision, three identify the intended gain and no serious new error is found.',
    'This panel screens one book. It cannot establish performance on other books.',
  ].join('\n'));
}

export function scoreReadingPanel(dir: string) {
  const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const key = Key.parse(read('private/key.json'));
  const coding = Coding.parse(read('private/coding.json'));
  const seen = new Set<string>();
  let preferred = 0, ties = 0, neither = 0, noticed = 0, coded = 0, serious = 0;
  const followups = new Set<string>();
  const recommended = { revision: 0, original: 0, both: 0, neither: 0, unsure: 0 };
  for (const file of fs.readdirSync(path.join(dir, 'responses')).filter((f) => f.endsWith('.json'))) {
    const data = read(path.join('responses', file));
    if (data?.phase === 'recall') {
      const answer = Recall.parse(data);
      const k = key.find((x) => x.reader === answer.reader);
      if (!k || followups.has(answer.reader)) throw new Error(`Unknown or duplicate recall in ${file}`);
      followups.add(answer.reader);
      const choice = answer.recommend;
      if (choice === 'A' || choice === 'B') recommended[choice === k.revision ? 'revision' : 'original']++;
      else if (choice === 'Both') recommended.both++;
      else if (choice === 'Neither') recommended.neither++;
      else recommended.unsure++;
      continue;
    }
    const answer = Response.parse(data);
    const k = key.find((x) => x.reader === answer.reader);
    if (!k || seen.has(answer.reader)) throw new Error(`Unknown or duplicate response in ${file}`);
    seen.add(answer.reader);
    if (answer.preference === k.revision) preferred++;
    if (answer.preference === 'tie') ties++;
    if (answer.preference === 'neither') neither++;
    const c = coding[answer.reader];
    if (c?.noticed) noticed++;
    if (c?.seriousNewError) serious++;
    if (c && c.noticed !== null && c.seriousNewError !== null) coded++;
  }
  if ([...followups].some((id) => !seen.has(id))) throw new Error('A follow-up is missing its first response.');
  const decision = serious ? 'stop' : coded < 5 ? 'pending' : preferred >= 4 && noticed >= 3 ? 'advance' : 'review';
  return { responses: seen.size, coded, preferred, original: seen.size - preferred - ties - neither, ties, neither, noticed, serious, decision, recalls: followups.size, recommended };
}
