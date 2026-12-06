const fs = require('node:fs');
const path = require('node:path');

if (process.env.NODE_TEST_CONTEXT || process.execArgv.includes('--test')) {
  for (const file of fs.readdirSync(__dirname).sort()) {
    if (file.endsWith('.test.js')) {
      require(path.join(__dirname, file));
    }
  }
} else {
  module.exports = require('./server');
}
