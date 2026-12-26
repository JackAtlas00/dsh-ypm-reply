import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSET_FILES } from '../lib/runtime.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

function allPackageFiles() {
  const files = [];
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name.startsWith('.tmp-')) continue;
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) files.push(relative(ROOT, absolute).split(sep).join('/'));
    }
  }
  walk(ROOT);
  return files;
}

function matchesPackPattern(relativePath, pattern) {
  const expression = pattern
    .split('*')
    .map(part => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&'))
    .join('[^/]*');
  return new RegExp(`^${expression}$`, 'u').test(relativePath);
}

test('every package files entry matches a real file and covers all embedded assets', () => {
  const packageFiles = PACKAGE.files;
  const diskFiles = allPackageFiles();
  assert.ok(Array.isArray(packageFiles) && packageFiles.length > 0);

  for (const pattern of packageFiles) {
    assert.ok(
      diskFiles.some(file => matchesPackPattern(file, pattern)),
      `package.json files entry matches nothing: ${pattern}`,
    );
  }

  for (const asset of ASSET_FILES) {
    assert.ok(diskFiles.includes(asset), `missing embedded asset: ${asset}`);
    assert.ok(
      packageFiles.some(pattern => matchesPackPattern(asset, pattern)),
      `package.json files does not include embedded asset: ${asset}`,
    );
  }
  assert.equal(ASSET_FILES.length, 8);
});

test('package manifests needed by host resolution are exported', () => {
  for (const subpath of ['./cordis.patch.yml', './package.json', './client', './icon']) {
    assert.equal(typeof PACKAGE.exports[subpath], 'string', `missing export: ${subpath}`);
  }
  assert.equal(PACKAGE.exports['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(PACKAGE.exports['./package.json'], './package.json');
});
