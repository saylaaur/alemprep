import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';

const execFileAsync = promisify(execFile);
const productionBuild = process.argv.includes('--production-build');
const port = productionBuild ? (process.env.PILOT_LOAD_PORT ?? '3104') : '3001';
if (!/^3[0-9]{3}$/.test(port)) throw new Error('A local pilot port in the 3000s is required');
const target = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
if (process.env.APP_ENV !== 'local' || target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
  throw new Error('E2E requires a local loopback Supabase target');
}
const cliPath = `${process.cwd()}/node_modules/.bin/supabase`;
const { stdout } = await execFileAsync(cliPath, ['status', '--output', 'json'], {
  cwd: process.cwd(),
});
const status = JSON.parse(stdout);

if (status.API_URL !== target.origin || !status.ANON_KEY || !status.SERVICE_ROLE_KEY) {
  throw new Error('local Supabase is not running or did not expose public test credentials');
}

process.env.NEXT_PUBLIC_SUPABASE_URL = status.API_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = status.ANON_KEY;
process.env.SUPABASE_SERVICE_ROLE_KEY = status.SERVICE_ROLE_KEY;
process.env.LEARNING_V1_ENABLED = process.env.LEARNING_V1_ENABLED === 'true' ? 'true' : 'false';
process.env.NEXT_PUBLIC_SITE_URL = `http://127.0.0.1:${port}`;
if (productionBuild) process.env.NEXT_PUBLIC_DATA_MODE = 'supabase';

const nextCli = `${process.cwd()}/node_modules/next/dist/bin/next`;
function runNext(args) {
  return spawn(process.execPath, [nextCli, ...args], { stdio: 'inherit' });
}

if (productionBuild) {
  const [buildStatus] = await once(runNext(['build']), 'exit');
  if (buildStatus !== 0) process.exit(buildStatus ?? 1);
}

const child = runNext([productionBuild ? 'start' : 'dev', '--hostname', '127.0.0.1', '--port', port]);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}

const exitCode = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', (code) => resolve(code ?? 1));
});
process.exit(exitCode);
