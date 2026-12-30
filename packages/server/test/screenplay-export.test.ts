import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { initProject, layoutScreenplay } from '@quillgon/core';
import { exportScreenplay, screenplayFile } from '../src/screenplay-export.js';

describe('screenplay exports', () => {
  it('keeps one title sheet outside the count and separates editable material from print matter', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'script-'));
    const store = await initProject(dir, { title: 'A & B', kind: 'screenplay', screenplay: { pages: 3, author: 'A. Writer' }, offline: true });
    try {
      await expect(screenplayFile(store, 'pdf')).rejects.toThrow('Write at least one scene');
      const body = 'INT. GARAGE - NIGHT\n\nA tag reads <UNCLAIMED>.\n\nROBIN\nAlready?\n' + 'Look at the little wheel. '.repeat(110).trim();
      store.saveCharacter({ bio: { id: 'robin', name: 'Robin' } });
      store.saveCard({ id: 's01', location: 'garage', pov: 'robin', characters: ['robin'] });
      store.saveStructure({ acts: [{ id: 'act', title: 'Not printed', chapters: [{ id: 'seq', title: 'Invisible', scenes: ['s01'] }] }] });
      store.saveProse('s01', body, 'generated');
      const pages = layoutScreenplay([{ id: 's01', body }]).pages.length;
      const output = await exportScreenplay(store, 'pdf');
      const loaded = await PDFDocument.load(fs.readFileSync(output.file));
      expect(loaded.getPageCount()).toBe(pages + 1);
      expect(loaded.getPage(1).getSize()).toEqual({ width: 612, height: 792 });
      expect(loaded.getAuthor()).toBe('A. Writer');
      const fdx = (await screenplayFile(store, 'fdx')).data.toString();
      expect(fdx).toContain('Type="Scene Heading"');
      expect(fdx).toContain('Type="Dialogue"');
      expect(fdx.match(/Type="Dialogue"/g)).toHaveLength(1);
      expect(fdx).toContain('Already?\nLook at');
      expect(fdx).toContain('A &amp; B');
      expect(fdx).toContain('&lt;UNCLAIMED&gt;');
      expect(fdx).not.toContain('(MORE)');
      const fountain = (await screenplayFile(store, 'fountain')).data.toString();
      expect(fountain).toBe('Title: A & B\nCredit: Written by\nAuthor: A. Writer\n\n' + body + '\n');
      const sign = 'INT. STATION - DAY\n\nA sign reads:\n\nTRACK CHANGE\nPLATFORM FOUR';
      store.saveProse('s01', sign, 'author');
      const notice = (await screenplayFile(store, 'fdx')).data.toString();
      expect(notice).toContain('Type="Action"><Text>TRACK CHANGE\nPLATFORM FOUR</Text>');
      expect(notice).not.toContain('Type="Dialogue"');
      expect((await screenplayFile(store, 'fountain')).data.toString()).toContain('!TRACK CHANGE\nPLATFORM FOUR');
      expect(store.scene('s01').prose?.body).toBe(sign);
      store.saveProse('s01', 'INT. CAFÉ - DAY\n\nŁUKASZ\nΓεια σου. Доброе утро. →', 'author');
      const multilingual = await screenplayFile(store, 'pdf');
      const proof = await PDFDocument.load(multilingual.data);
      expect(proof.getPageCount()).toBe(2);
      // A broken subset still has searchable text. Verify the actual font
      // programs, including the outlines referenced by composite glyphs.
      const streams = proof.context.enumerateIndirectObjects().flatMap(([, object]) =>
        object instanceof PDFRawStream ? [Buffer.from(decodePDFRawStream(object).decode())] : []
      );
      const resolve = createRequire(import.meta.url).resolve;
      for (const font of ['courier-prime/400Regular/CourierPrime_400Regular', 'noto-sans-mono/400Regular/NotoSansMono_400Regular']) {
        const ttf = fs.readFileSync(resolve('@expo-google-fonts/' + font + '.ttf'));
        expect(streams.some((stream) => stream.equals(ttf)), font).toBe(true);
      }
      store.saveProse('s01', 'INT. CAFÉ - DAY\n\nThe sign reads 桥.', 'author');
      await expect(screenplayFile(store, 'pdf')).rejects.toThrow(/桥.*Fountain/);
      expect((await screenplayFile(store, 'fountain')).data.toString()).toContain('桥');
    } finally {
      store.close();
    }
  });
});
