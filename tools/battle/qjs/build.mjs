// Bundles the battle service (service.mjs) into one ES module for QuickJS: node qjs/build.mjs [output folder].
// The default output is app/build/generated/battleService/battle-service.js.
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {resolve, dirname} from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const output = resolve(process.argv[2] || resolve(root, '../../../app/build/generated/battleService'), 'battle-service.js');
await build({entryPoints: [resolve(root, 'service.mjs')], outfile: output, bundle: true, minify: true, format: 'esm',
  platform: 'browser', target: 'es2022', external: ['qjs:std', 'node:readline'], legalComments: 'eof', logLevel: 'warning'});
console.log(`Battle service: ${output}`);
