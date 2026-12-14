import { randomBytes } from 'node:crypto';
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { parseEnv } from 'node:util';

const path = '.env.local';
let source = await readFile(path, 'utf8');
const settings = parseEnv(source);
const generated = [];
for (const key of ['TRAVEL_SESSION_SECRET', 'CRON_SECRET']) {
  if (settings[key]) continue;
  const line = key + '=' + randomBytes(32).toString('hex');
  const blank = new RegExp('^[ \\t]*' + key + '[ \\t]*=[ \\t]*(?:""|\'\')?[ \\t]*$', 'm');
  source = blank.test(source) ? source.replace(blank, line) : source.trimEnd() + '\n' + line + '\n';
  generated.push(key);
}
if (generated.length) {
  await chmod(path, 0o600);
  await writeFile(path, source);
  console.log('Generated in .env.local:', generated.join(', '));
} else {
  console.log('Both travel secrets are already configured.');
}
