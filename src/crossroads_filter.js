const fragments = require('../data/crossroads_exclude.json');

function isExcluded(url) {
  return fragments.some(fragment => url.includes(fragment));
}

function pruneRow(row) {
  row.travelers = row.travelers.filter(item => !isExcluded(item.url));
  row.step.fromIndex = row.travelers.findIndex(item => item.url === row.step.sourceUrl);
  if (row.travelers.filter(item => item.regret === '不后悔').length < 2) row.pattern = '';
  return row;
}

module.exports = {isExcluded, pruneRow};
