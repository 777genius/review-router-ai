import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

// Mixkit files are local-only under its sound-effects license.
const assets = [
  ['typing-original.wav', 2531, '0e9e5026be70c13195c2496151205f237c2858193d24d9ec7648a1a0ff55e2a6'],
  ['cursor.wav', 275, '2aadf05f1f1976a132fe72a9ade13b14f1277aaed4f69d4ffd2f5c1f1c9966c7'],
  ['select.wav', 3124, '00270a1847195cddb82d1b10c9407880ce311f522284afaefdc218fbba70d3ed'],
  ['memory.wav', 234, '7923f2c1383daa8f6d51ce1ce834dd1e59ffd4e8eea8aba142d12ba2f96ebdd2'],
  ['transition.wav', 166, 'ca5a0206a7e6b12893a5727cb98a9d43ab02893153465eb21d43fb7b9e6616c3'],
];
const output = join(process.cwd(), 'public', 'mixkit-local');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
await mkdir(output, {recursive: true});
for (const [name, id, expected] of assets) {
  const destination = join(output, name);
  const existing = await readFile(destination).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) {
    if (sha256(existing) !== expected) throw new Error(`${name} already exists with different contents; preserve it and inspect manually`);
    console.log(`${name}: verified`);
    continue;
  }
  const response = await fetch(`https://assets.mixkit.co/active_storage/sfx/${id}/${id}.wav`);
  if (!response.ok) throw new Error(`Mixkit returned HTTP ${response.status} for ${name}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== expected) throw new Error(`Mixkit bytes changed for ${name}; review before using`);
  await writeFile(destination, bytes, {flag: 'wx'});
  console.log(`${name}: downloaded and verified`);
}
