#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const benchmarkRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const runtimeRoot = join(benchmarkRoot, '.runtime');
const repository = join(runtimeRoot, 'repository');
const patches = join(runtimeRoot, 'patches');
const manifest = JSON.parse(
  readFileSync(join(benchmarkRoot, 'manifest.json'), 'utf8')
);
const offline = process.argv.includes('--offline');

function runGit(args, options = {}) {
  return execFileSync('git', ['-C', repository, ...args], {
    encoding: options.encoding ?? 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
  });
}

function hasCommit(sha) {
  try {
    runGit(['cat-file', '-e', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

mkdirSync(runtimeRoot, { recursive: true });
try {
  runGit(['rev-parse', '--git-dir']);
} catch {
  mkdirSync(repository, { recursive: true });
  execFileSync('git', ['init', '--quiet', repository]);
}

let remote;
try {
  remote = runGit(['remote', 'get-url', 'origin']).trim();
} catch {
  runGit(['remote', 'add', 'origin', manifest.upstream.repository]);
  remote = manifest.upstream.repository;
}
if (remote !== manifest.upstream.repository) {
  throw new Error(
    `origin is ${remote}; expected ${manifest.upstream.repository}. Remove ${repository} and retry.`
  );
}

const commits = new Set([manifest.upstream.sourcePin]);
for (const scenario of manifest.scenarios) {
  commits.add(scenario.commit.base);
  commits.add(scenario.commit.head);
}

for (const sha of [...commits].sort()) {
  if (!hasCommit(sha)) {
    if (offline) {
      throw new Error(`offline acquisition is missing commit ${sha}`);
    }
    process.stdout.write(`Fetching ${sha}\n`);
    runGit([
      'fetch',
      '--quiet',
      '--no-tags',
      '--depth=1',
      'origin',
      `${sha}:refs/patchproof/${sha}`,
    ]);
  }
  runGit(['update-ref', `refs/patchproof/${sha}`, sha]);
}

mkdirSync(patches, { recursive: true });
for (const scenario of manifest.scenarios) {
  const patch = runGit(
    [
      'diff',
      '--binary',
      '--full-index',
      '--no-ext-diff',
      '--no-renames',
      scenario.commit.base,
      scenario.commit.head,
      '--',
    ],
    { encoding: 'buffer' }
  );
  writeFileSync(join(patches, `${scenario.id}.patch`), patch);
}

const license = runGit([
  'show',
  `${manifest.upstream.sourcePin}:${manifest.upstream.license.path}`,
]);
writeFileSync(join(runtimeRoot, 'UPSTREAM_LICENSE.md'), license);
writeFileSync(
  join(runtimeRoot, 'acquisition.json'),
  `${JSON.stringify(
    {
      schemaVersion: '1.0.0',
      benchmark: manifest.benchmark,
      repository: manifest.upstream.repository,
      sourcePin: manifest.upstream.sourcePin,
      license: manifest.upstream.license,
      commits: [...commits].sort(),
      patches: manifest.scenarios.map(({ id, commit }) => ({
        id,
        base: commit.base,
        head: commit.head,
        path: `patches/${id}.patch`,
      })),
    },
    null,
    2
  )}\n`
);

execFileSync(process.execPath, [join(benchmarkRoot, 'scripts', 'verify.mjs')], {
  stdio: 'inherit',
});
