// src/utils/financeSave.js
//
// Saves one requirement's uploaded rows to Firestore with "replace only those
// months" semantics (see financeParser.mergeEntries). Database access goes
// through a tiny adapter so the browser upload page (firestoreClient proxy) and
// Node import scripts (firebase-admin) run exactly the same logic:
//
//   adapter.loadSourceEntries(sourceKey) -> [{ id, entries }]   existing financeentries docs
//   adapter.commit(ops)                  -> writes [{ op: 'set'|'delete', col, id, data? }]
//   adapter.timestamp()                  -> server timestamp value
import { buildPeople, mergeEntries, summarize } from './financeParser.js';

export const SUMMARY_COLLECTION = 'financemaster';
export const ENTRIES_COLLECTION = 'financeentries';
export const SOURCES_COLLECTION = 'financesources';

const PEOPLE_PER_COMMIT = 50; // 2 writes each; entries docs can be ~15 KB
const DELETES_PER_COMMIT = 400;

export async function saveFinanceSource(adapter, source, newEntries, onProgress = () => {}) {
  onProgress({ label: 'Reading existing data', done: 0, total: 1 });
  const existingDocs = await adapter.loadSourceEntries(source.key);
  const existingEntries = existingDocs.flatMap((d) => d.entries || []);
  const { entries, replacedMonths } = mergeEntries(existingEntries, newEntries);
  const people = buildPeople(entries, source);

  // Write the new data first, then remove people no longer present, so a
  // failure part-way never leaves this requirement empty.
  const total = people.length;
  for (let i = 0; i < total; i += PEOPLE_PER_COMMIT) {
    onProgress({ label: 'Saving', done: i, total });
    const ops = [];
    for (const person of people.slice(i, i + PEOPLE_PER_COMMIT)) {
      ops.push({ op: 'set', col: SUMMARY_COLLECTION, id: person.id, data: { ...person.summary, updated_at: adapter.timestamp() } });
      ops.push({ op: 'set', col: ENTRIES_COLLECTION, id: person.id, data: { source_key: source.key, entries: person.entries } });
    }
    await adapter.commit(ops);
  }

  const keep = new Set(people.map((p) => p.id));
  const stale = existingDocs.map((d) => d.id).filter((id) => !keep.has(id));
  for (let i = 0; i < stale.length; i += DELETES_PER_COMMIT / 2) {
    onProgress({ label: 'Removing old records', done: i, total: stale.length });
    const ops = [];
    for (const id of stale.slice(i, i + DELETES_PER_COMMIT / 2)) {
      ops.push({ op: 'delete', col: SUMMARY_COLLECTION, id });
      ops.push({ op: 'delete', col: ENTRIES_COLLECTION, id });
    }
    await adapter.commit(ops);
  }

  const totals = summarize(entries);
  await adapter.commit([
    {
      op: 'set',
      col: SOURCES_COLLECTION,
      id: source.key,
      data: {
        key: source.key,
        type: source.type,
        name: source.name,
        people: people.length,
        ...totals,
        last_upload_file: source.fileName || '',
        last_upload_months: replacedMonths,
        updated_at: adapter.timestamp(),
      },
    },
  ]);

  return { people: people.length, removed: stale.length, replacedMonths, keptRows: entries.length - newEntries.length, ...totals };
}
