/**
 * Fork conditions: the 1–3 circumstances that separate travelers at a crossroad.
 * Built offline (data/crossroads_conditions.json); every tag carries the author's
 * own words. The server only joins them onto a library slice, no model calls.
 */

const fs = require('node:fs');

function loadConditions(file) {
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const byId = new Map();
  for (const row of data?.crossroads || []) byId.set(row.id, row);
  return byId;
}

/** Returns { conditions, values, travelers } without touching the shared library row. */
function attachConditions(entry, travelers) {
  if (!entry || !Array.isArray(entry.conditions)) return { conditions: [], values: [], travelers };
  const byUrl = new Map((entry.travelers || []).map(person => [person.url, person]));
  const tagged = travelers.map(person => ({
    ...person,
    // Only tags the author actually wrote about; "文中没提" is the absence of a tag.
    tags: (byUrl.get(person.url)?.tags || []).filter(tag => tag.quote && (tag.status === '符合' || tag.status === '不符合'))
      .map(({ conditionId, status, quote }) => ({ conditionId, status, quote })),
    // What the author said they cared about, in their own words (the seven fixed dimensions).
    values: (byUrl.get(person.url)?.values || []).filter(value => value.quote && value.dimension !== '其他')
      .map(({ dimension, quote }) => ({ dimension, quote })),
  }));
  const tally = new Map();
  for (const person of tagged) for (const name of new Set(person.values.map(value => value.dimension))) tally.set(name, (tally.get(name) || 0) + 1);
  // A dimension only one author mentioned is not worth asking about.
  const values = [...tally].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]).map(([dimension, count]) => ({ dimension, count }));
  const conditions = entry.conditions.map(({ id, question, options }) => {
    const count = status => tagged.filter(person => person.tags.some(tag => tag.conditionId === id && tag.status === status)).length;
    const yes = count('符合');
    const no = count('不符合');
    return { id, question, options, counts: { yes, no, unsaid: tagged.length - yes - no } };
  }).filter(item => item.counts.yes + item.counts.no > 0);
  return { conditions, values, travelers: tagged };
}

module.exports = { loadConditions, attachConditions };
