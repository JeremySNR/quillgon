/**
 * Proofread a whole written book: one read for what slips between scenes (a deadline that
 * moves, a "he" who was "she", the same opening again and again), then a fix of each scene
 * named. The same step the app and the rebuild script run.
 *
 *   tsx scripts/proof.ts <book> [--copy <new-dir>] [--report-only]
 *
 * With --copy the book is copied first and the copy is proofread, so the book is untouched.
 */
import fs from 'node:fs';
import { Engine, GraphStore, proofMarkdown } from '@quillgon/core';
import { createSuite } from '@quillgon/agents';
import { loadSavedKeys } from '@quillgon/server/keys';

loadSavedKeys();
const args = process.argv.slice(2);
const copyAt = args.indexOf('--copy');
const copy = copyAt >= 0 ? args[copyAt + 1] : undefined;
const source = args.find((a, i) => !a.startsWith('--') && i !== copyAt + 1);
if (!source) throw new Error('usage: tsx scripts/proof.ts <book> [--copy <new-dir>] [--report-only]');
if (copy) {
  if (fs.existsSync(copy)) throw new Error(`${copy} already exists`);
  fs.cpSync(source, copy, { recursive: true });
}
const store = GraphStore.open(copy ?? source, { noIndex: true });
const engine = new Engine(store, createSuite(store));
const started = Date.now();
const r = await engine.proof({ fix: !args.includes('--report-only'), progress: (_s, d) => d && console.log(`  ${d}`) });
console.log(proofMarkdown(r));
console.log(`${Math.round((Date.now() - started) / 60000)} min`);
store.close();
