/**
 * Read a finished book again with a different reader model, on a copy, so the book itself is
 * untouched: a second opinion on a score, from a model that did not write the book.
 *
 *   tsx scripts/reread.ts <book> <copy-dir> --model gpt-6.3-astra [--effort medium] [--mode prose|outline]
 *
 * Prints and saves (in the copy's reports/) the same reader report the app makes.
 */
import fs from 'node:fs';
import { Engine, GraphStore } from '@quillgon/core';
import { createSuite } from '@quillgon/agents';
import { loadSavedKeys } from '@quillgon/server/keys';

loadSavedKeys();
const [source, copy] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--'));
const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
};
const model = flag('model');
if (!source || !copy || !model) throw new Error('usage: tsx scripts/reread.ts <book> <copy-dir> --model <id> [--effort medium] [--mode prose|outline]');
if (fs.existsSync(copy)) throw new Error(`${copy} already exists`);
fs.cpSync(source, copy, { recursive: true });

const store = GraphStore.open(copy, { noIndex: true });
const reader = store.book.models?.reader;
store.saveBook({ ...store.book, models: { ...store.book.models!, reader: { ...reader!, provider: 'openai', model, effort: (flag('effort') as 'medium') ?? reader?.effort ?? 'medium' } } });
store.reload();
const engine = new Engine(store, createSuite(store));
const started = Date.now();
const r = await engine.reader({ mode: (flag('mode') as 'prose' | 'outline') ?? 'prose', progress: (_s, d) => d && process.stdout.write(`\r${d}                    `) });
const telegraphed = r.twists.filter((t) => t.verdict === 'guessable' || t.verdict === 'guessable-and-unearned').length;
const dist = [1, 2, 3, 4, 5].map((n) => r.engagement.filter((e) => e.engagement === n).length);
console.log(`\n${source}\n  ${model}: mean ${r.mean_engagement}/5 over ${r.engagement.length} scenes; scores 1–5: ${dist.join('/')}; slow runs ${r.boredom.length}; confusions ${r.confusions.length} (${r.confusions.filter((c) => !c.resolved_in).length} unresolved); twists telegraphed ${telegraphed}/${r.twists.length}; ${Math.round((Date.now() - started) / 60000)} min`);
store.close();
