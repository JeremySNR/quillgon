import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, type PDFPage } from 'pdf-lib';
import { fountainScene, layoutScreenplay, scriptBlocks, wrapCells, type GraphStore, type ScriptScene, type ScriptElement } from '@quillgon/core';

const mime = {
  pdf: 'application/pdf',
  fountain: 'text/plain; charset=utf-8',
  fdx: 'application/xml; charset=utf-8',
};
export type FilmFormat = keyof typeof mime;
export const isFilmFormat = (s: string): s is FilmFormat => Object.hasOwn(mime, s);

function xml(s: string) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

const fdxType: Record<ScriptElement['kind'], string> = {
  heading: 'Scene Heading', action: 'Action', character: 'Character',
  dialogue: 'Dialogue', parenthetical: 'Parenthetical', transition: 'Transition',
};

function finalDraft(scenes: ScriptScene[], title: string, author: string) {
  // Multiple source lines of a single speech or action paragraph have no
  // paragraph spacing between them. Preserve those breaks inside one Text node.
  const body = scenes.flatMap((s) => scriptBlocks(s.body)).flatMap((block) => {
    const paragraphs: ScriptElement[] = [];
    for (const el of block.elements) {
      const prior = paragraphs.at(-1);
      if (prior?.kind === el.kind && (el.kind === 'dialogue' || el.kind === 'action')) prior.text += '\n' + el.text;
      else paragraphs.push({ ...el });
    }
    return paragraphs;
  })
    .map(({ kind, text }) => '    <Paragraph Type="' + fdxType[kind] + '"><Text>' + xml(text) + '</Text></Paragraph>');
  const titlePage = [...Array<string>(17).fill(''), title.toUpperCase(), ...(author ? ['', '', 'Written by', '', author] : [])]
    .map((s) => '    <Paragraph Alignment="Center"><Text>' + xml(s) + '</Text></Paragraph>');
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<FinalDraft DocumentType="Script" Template="No" Version="1">',
    '  <Content>', ...body, '  </Content>', '  <TitlePage><Content>', ...titlePage, '  </Content></TitlePage>', '</FinalDraft>', ''].join('\n');
}

// Resolve the same licensed fonts in the source tree and the packaged server.
// Only load the fallback when the text needs it. PDF-lib otherwise silently
// substitutes .notdef for an unavailable character in an embedded font.
const resolveFont = createRequire(import.meta.url).resolve;
async function typesetter(doc: PDFDocument) {
  doc.registerFontkit(fontkit);
  const primary = await doc.embedFont(fs.readFileSync(resolveFont('@expo-google-fonts/courier-prime/400Regular/CourierPrime_400Regular.ttf')), { subset: true });
  const supported = new Set(primary.getCharacterSet());
  const loadFallback = async () => {
    const font = await doc.embedFont(fs.readFileSync(resolveFont('@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf')), { subset: true });
    return { font, characters: new Set(font.getCharacterSet()) };
  };
  let fallback: Awaited<ReturnType<typeof loadFallback>> | undefined;
  return async (page: PDFPage, text: string, x: number, y: number) => {
    let run = '';
    let font = primary;
    const flush = () => {
      if (run) page.drawText(run, { font, size: 12, x, y });
      x += Array.from(run).length * 7.2;
      run = '';
    };
    for (const char of text.normalize('NFC')) {
      const code = char.codePointAt(0)!;
      const missing = !supported.has(code);
      if (missing) {
        fallback ??= await loadFallback();
        if (!fallback.characters.has(code)) throw new Error('The PDF fonts cannot print “' + char + '” (U+' + code.toString(16).toUpperCase() + '). Use Fountain or Final Draft to keep all Unicode text.');
      }
      const next = missing ? fallback!.font : primary;
      if (next !== font) { flush(); font = next; }
      run += char;
    }
    flush();
  };
}

async function pdf(pages: ReturnType<typeof layoutScreenplay>['pages'], title: string, author: string) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  if (author) doc.setAuthor(author);
  doc.setCreator('Quillgon');
  const draw = await typesetter(doc);
  const cover = doc.addPage([612, 792]);
  let y = 500;
  for (const field of [title.toUpperCase(), ...(author ? ['Written by', author] : [])]) {
    for (const line of wrapCells(field, 56)) {
      await draw(cover, line, (612 - Array.from(line).length * 7.2) / 2, y);
      y -= 12;
    }
    y -= 24;
  }
  for (const [i, lines] of pages.entries()) {
    const page = doc.addPage([612, 792]);
    if (i > 0) {
      const number = String(i + 1) + '.';
      await draw(page, number, 540 - 7.2 * number.length, 748);
    }
    for (const { row, col, text } of lines) await draw(page, text, 108 + 7.2 * col, 711 - 12 * row);
  }
  return Buffer.from(await doc.save());
}

/** Editable formats contain the author's words. Continuation cues and pagination
 * belong to the renderer, so the next editor can reflow them after a change. */
export async function screenplayFile(store: GraphStore, format: FilmFormat) {
  if (store.book.kind !== 'screenplay' || !isFilmFormat(format)) throw new Error('Choose a screenplay and a supported script format.');
  const scenes = store.order().map((id) => ({ id, body: store.scene(id).prose?.body.trim() ?? '' })).filter((s) => s.body);
  if (!scenes.length) throw new Error('Write at least one scene before exporting.');
  const title = store.book.title.replace(/\s+/g, ' ').trim();
  const author = store.book.screenplay?.author.replace(/\s+/g, ' ').trim() ?? '';
  const stem = title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'screenplay';
  const layout = layoutScreenplay(scenes);
  let data: Buffer;
  if (format === 'pdf') {
    data = await pdf(layout.pages, title, author);
  } else if (format === 'fountain') {
    const front = ['Title: ' + title, ...(author ? ['Credit: Written by', 'Author: ' + author] : [])].join('\n');
    data = Buffer.from([front, ...scenes.map((s) => fountainScene(s.body))].join('\n\n') + '\n');
  } else data = Buffer.from(finalDraft(scenes, title, author));
  return { name: stem + '.' + format, type: mime[format], data, pages: layout.pages.length };
}

export async function exportScreenplay(store: GraphStore, format: FilmFormat) {
  const out = await screenplayFile(store, format);
  const file = path.join(store.dir, 'export', out.name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.data);
  return { file, pages: out.pages };
}
