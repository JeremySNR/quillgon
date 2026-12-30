import type { Project } from '../project.js';
import { hashValue } from '../util.js';

// Include prose and locks, cast states, story links, author intent and writing settings.
// Cost logs and reader reports change during a review and are not manuscript content.
export function editorialSource(p: Project) {
  return hashValue({
    book: { ...p.book, health: undefined }, intent: p.intent, structure: p.structure, timeline: p.timeline, locations: p.locations,
    facts: p.factGlossary, style: [p.style.sheet, p.style.bannedRaw, p.style.samples, p.style.reference],
    scenes: Object.fromEntries(p.scenes), characters: Object.fromEntries(p.characters), threads: Object.fromEntries(p.threads),
    obligations: Object.fromEntries(p.obligations), plotPoints: Object.fromEntries(p.plotPoints),
  });
}
