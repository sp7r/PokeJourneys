// The update check (Releases.cs) on a running PokeJourneys server: publishing a release turns older apps away at once,
// even while requests from them keep arriving during the publish. It uploads tiny test releases with version codes above
// every existing one and unpublishes them at the end, so point it at a test server only (and nothing else can be
// published there meanwhile). Usage: node test/server-update-check.mjs <server url> <its admin-key.txt>
import {readFileSync} from 'node:fs';

const [base = 'http://127.0.0.1:5280', keyFile] = process.argv.slice(2);
if (!keyFile) { console.error('Usage: node test/server-update-check.mjs <server url> <admin-key.txt>'); process.exit(2); }
const adminKey = readFileSync(keyFile, 'utf8').trim();
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const admin = async (method, path, body) => {
  const answer = await fetch(base + '/api/admin/releases' + path, {method, headers: {'X-Admin-Key': adminKey, ...(body instanceof FormData ? {} : {'Content-Type': 'application/json'})},
    body: body instanceof FormData ? body : body && JSON.stringify(body)});
  return {status: answer.status, body: await answer.json().catch(() => null)};
};
// What an app of [code] hears from the game API: 426 when it must update.
const gate = async code => (await fetch(base + '/api/me', {headers: {'X-App-Version': String(code)}})).status;

const existing = (await admin('GET', '/')).body ?? [];
let code = Math.max(1000, ...existing.map(r => r.versionCode)) + 1;
const apk = new Blob([Buffer.from('504b0506' + '00'.repeat(18), 'hex')], {type: 'application/vnd.android.package-archive'});
const uploaded = [];
async function release() {
  const form = new FormData();
  form.append('apk', apk, 'test.apk');
  form.append('version', `99.0.${code}`);
  form.append('versionCode', String(code));
  form.append('notes', 'Update check test');
  form.append('reason', 'update check test');
  const answer = await admin('POST', '/', form);
  if (answer.status !== 200) throw new Error(`upload: ${answer.status} ${JSON.stringify(answer.body)}`);
  uploaded.push(answer.body.after.id);
  return {id: answer.body.after.id, code: code++};
}
const publish = (id, published) => admin('PUT', `/${id}`, {published, reason: 'update check test'});

try {
  let current = await release();
  await publish(current.id, true);
  check(await gate(current.code) === 401 && await gate(current.code - 1) === 426, 'the newest release is required');
  for (let round = 1; round <= 5; round++) {
    const next = await release();
    // Requests from the current app keep arriving while the newer one is published.
    let busy = true;
    const hammer = Array.from({length: 20}, async () => { while (busy) await gate(current.code); });
    await new Promise(resolve => setTimeout(resolve, 100));
    await publish(next.id, true);
    const right = await Promise.all(Array.from({length: 10}, () => gate(current.code)));
    busy = false;
    await Promise.all(hammer);
    const after = await gate(current.code);
    check(right.every(status => status === 426) && after === 426 && await gate(next.code) === 401,
      `round ${round}: the moment ${next.code} is published, ${current.code} must update (${right.join(',')}, then ${after})`);
    current = next;
  }
} finally {
  for (const id of uploaded) await publish(id, false);
}
check(await gate(1) === 426 && (await fetch(base + '/api/me')).status === 401, 'with the test releases unpublished, apps without a version are welcome again');
console.log(failures.length ? `${failures.length} checks failed` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
