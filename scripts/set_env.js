/**
 * Set or add KEY=VALUE pairs in the local, untracked .env without printing it.
 * Usage: node scripts/set_env.js KEY=VALUE [KEY=VALUE ...]
 */
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '..', '.env');
let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
for (const pair of process.argv.slice(2)) {
  const i = pair.indexOf('=');
  if (i <= 0) continue;
  const key = pair.slice(0, i);
  const line = `${key}=${pair.slice(i + 1)}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  text = re.test(text) ? text.replace(re, line) : `${text.replace(/\s*$/, '')}\n${line}\n`;
  console.log(`set ${key}`);
}
fs.writeFileSync(envPath, text);
