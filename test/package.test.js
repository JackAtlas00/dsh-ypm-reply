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
  // npm's `files` supports directory entries; they include everything below.
  if (!pattern.includes('*')) {
    return relativePath === pattern || relativePath.startsWith(`${pattern}/`);
  }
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
  assert.ok(diskFiles.includes('lib/ocr.js'), 'missing lib/ocr.js');
  assert.ok(
    packageFiles.some(pattern => matchesPackPattern('lib/ocr.js', pattern)),
    'package.json files does not cover lib/ocr.js',
  );
  for (const source of ['core/index.js', 'core/ocr.js', 'core/stream.js', 'core/timeout.js', 'adapters/dsh-host/index.js']) {
    assert.ok(diskFiles.includes(source), `missing extracted source: ${source}`);
    assert.ok(
      packageFiles.some(pattern => matchesPackPattern(source, pattern)),
      `package.json files does not cover extracted source: ${source}`,
    );
  }
});

test('package manifests needed by host resolution are exported', () => {
  for (const subpath of [
    './cordis.patch.yml',
    './package.json',
    './client',
    './icon',
    './core',
    './adapters/*',
    './adapters/dsh-host',
    './lib/*.js',
  ]) {
    assert.equal(typeof PACKAGE.exports[subpath], 'string', `missing export: ${subpath}`);
  }
  assert.equal(PACKAGE.exports['./core'], './core/index.js');
  assert.equal(PACKAGE.exports['./adapters/*'], './adapters/*');
  assert.equal(PACKAGE.exports['./adapters/dsh-host'], './adapters/dsh-host/index.js');
  assert.equal(PACKAGE.exports['./lib/*.js'], './lib/*.js');
  assert.equal(PACKAGE.exports['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(PACKAGE.exports['./package.json'], './package.json');
});

test('OCR ports adapter is importable through its public package subpath', async () => {
  const services = await import('dsh-ypm-reply/adapters/dsh-host/services.js');
  assert.equal(typeof services.createOcrPorts, 'function');
  assert.equal(typeof services.readDefaultSelection, 'function');
  assert.equal(typeof services.resolveOptionalService, 'function');
});

test('adapter directory and legacy lib imports resolve through the package exports map', async () => {
  const host = await import('dsh-ypm-reply/adapters/dsh-host');
  assert.equal(typeof host.apply, 'function');
  assert.equal(typeof host.readRequestBody, 'function');
  assert.equal(typeof host.lookupFallbackModel, 'function');

  const contract = await import('dsh-ypm-reply/lib/contract.js');
  assert.equal(typeof contract.normalizeReply, 'function');
  assert.equal(typeof contract.parseGeneratePayload, 'function');
});

test('dsh client manifest injects sidebar, layout, and session services', () => {
  assert.equal(PACKAGE.dsh?.client?.platform, 'web');
  assert.equal(PACKAGE.dsh?.client?.immediately, true);
  assert.deepEqual(PACKAGE.dsh?.client?.inject, [
    '@deepseek-ai/dsh-client-ui-sidebar',
    '@deepseek-ai/dsh-client-ui-layout',
    '@deepseek-ai/dsh-client-ui-session',
  ]);
});

test('DSH compatibility is pinned to the verified runtime build', () => {
  assert.equal(PACKAGE.engines?.dsh, '0.4.0-rc.1');
  assert.equal(PACKAGE.engines?.node, '^24.22.3 || >=26.13.1');
});

test('host-provided client UI packages are declared as optional peers', () => {
  for (const name of PACKAGE.dsh.client.inject) {
    assert.equal(PACKAGE.peerDependencies?.[name], '0.4.0-rc.1', `missing peer range: ${name}`);
    assert.equal(PACKAGE.peerDependenciesMeta?.[name]?.optional, true, `peer must be optional: ${name}`);
  }
});

test('icon.svg uses the official Lucide feather paths and locale files stay aligned', () => {
  const svg = readFileSync(join(ROOT, 'icon.svg'), 'utf8');
  assert.match(svg, /viewBox="0 0 64 64"/u);
  assert.match(svg, /M14\.086 18\.412A2 2 0 0 1 12\.67 19H5v-7\.672a2 2 0 0 1 \.586-1\.414L11\.75 3\.75a6 6 0 1 1 8\.49 8\.49z/u);
  assert.match(svg, /M16 8 2 22/u);
  assert.match(svg, /M17\.488 15H9/u);
  assert.match(svg, /Lucide/u);

  const zh = JSON.parse(readFileSync(join(ROOT, 'locale', 'zh.json'), 'utf8'));
  const en = JSON.parse(readFileSync(join(ROOT, 'locale', 'en.json'), 'utf8'));
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(zh.meta).sort(), Object.keys(en.meta).sort());
  assert.ok(zh.meta.title.trim().length > 0);
  assert.ok(en.meta.title.trim().length > 0);
  assert.ok(zh.meta.description.trim().length > 0);
  assert.ok(en.meta.description.trim().length > 0);
  assert.doesNotMatch(zh.meta.description, /初始未选|无默认|输入框下方/u);
  assert.doesNotMatch(en.meta.description, /starts unselected|with no default|below the composer/iu);
});
