/**
 * Saved items for the sample footprints (shown as samples in the UI). Every item
 * is a real answer already in the library, with its real title, author and link;
 * only the "this person saved it" part is made up, so no save time is given.
 */

const SAMPLE_DIMENSIONS = {
  persona_researcher: ['成长机会', '日常质量'],
  persona_builder: ['自己做主', '生活保障'],
  persona_gentle: ['关系照顾', '公平原则'],
};
const SHARE = [8, 4]; // main concern, second concern

/** @param {Map<string, object>} rows library rows by id, each with `.fork` (conditions entry) */
function sampleFavorites(personaId, rows) {
  const wanted = SAMPLE_DIMENSIONS[personaId] || SAMPLE_DIMENSIONS.persona_researcher;
  const seen = new Set();
  return wanted.flatMap((dimension, rank) => {
    // One crossroad at a time, so the sample does not look like a single topic.
    const lanes = [...rows.values()].map(row => {
      const values = new Map((row.fork?.travelers || []).map(person => [person.url, person.values || []]));
      return row.travelers.filter(person => (values.get(person.url) || [])
        .some(value => value.dimension === dimension && String(person.excerpt || '').includes(value.quote)));
    });
    const picked = [];
    for (let depth = 0; picked.length < SHARE[rank] && lanes.some(lane => lane.length > depth); depth += 1) {
      for (const lane of lanes) {
        const person = lane[depth];
        if (!person || picked.length >= SHARE[rank] || seen.has(person.url)) continue;
        seen.add(person.url);
        picked.push({
          title: person.title, url: person.url, authorName: person.authorName, authorBadge: '', authorityLevel: '',
          voteUpCount: person.voteUpCount || 0, excerpt: person.excerpt, excerptLong: person.excerpt,
          commentHighlight: '', fromFavorites: true, favTime: 0,
        });
      }
    }
    return picked;
  });
}

module.exports = { sampleFavorites, SAMPLE_DIMENSIONS };
