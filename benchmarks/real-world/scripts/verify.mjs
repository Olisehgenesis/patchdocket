#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const benchmarkRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const runtimeRoot = join(benchmarkRoot, '.runtime');
const repository = join(runtimeRoot, 'repository');
const manifest = JSON.parse(
  readFileSync(join(benchmarkRoot, 'manifest.json'), 'utf8')
);

function fail(message) {
  throw new Error(message);
}

function git(args, encoding = 'utf8') {
  return execFileSync('git', ['-C', repository, ...args], {
    encoding,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertEqual(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(
      `${label} mismatch\nexpected: ${JSON.stringify(expected)}\nactual:   ${JSON.stringify(actual)}`
    );
  }
}

function assertPathAt(path, sha, label) {
  try {
    git(['cat-file', '-e', `${sha}:${path}`]);
  } catch {
    fail(`${label}: ${path} does not exist at ${sha}`);
  }
}

if (!existsSync(repository)) {
  fail('runtime repository is missing; run scripts/acquire.mjs first');
}
if (manifest.schemaVersion !== '1.0.0') {
  fail(`unsupported manifest schema ${manifest.schemaVersion}`);
}
if (manifest.scenarios.length < 5 || manifest.scenarios.length > 10) {
  fail('the benchmark must contain 5-10 scenarios');
}

const ids = new Set();
const shaPattern = /^[0-9a-f]{40}$/;
const requiredCommits = new Set([manifest.upstream.sourcePin]);
for (const scenario of manifest.scenarios) {
  if (ids.has(scenario.id)) {
    fail(`duplicate scenario id ${scenario.id}`);
  }
  ids.add(scenario.id);
  requiredCommits.add(scenario.commit.base);
  requiredCommits.add(scenario.commit.head);
  if (
    !shaPattern.test(scenario.commit.base) ||
    !shaPattern.test(scenario.commit.head)
  ) {
    fail(`${scenario.id}: commits must be full 40-character SHAs`);
  }

  const commitObject = git(['cat-file', '-p', scenario.commit.head]);
  const parent = commitObject.match(/^parent ([0-9a-f]{40})$/m)?.[1];
  assertEqual(parent, scenario.commit.base, `${scenario.id} parent`);

  const metadata = git([
    'show',
    '-s',
    '--format=%aI%n%s',
    scenario.commit.head,
  ])
    .trimEnd()
    .split('\n');
  assertEqual(metadata[0], scenario.commit.authoredAt, `${scenario.id} date`);
  assertEqual(metadata.slice(1).join('\n'), scenario.commit.subject, `${scenario.id} subject`);

  const changeFields = git(
    [
      'diff',
      '--name-status',
      '-z',
      scenario.commit.base,
      scenario.commit.head,
      '--',
    ],
    'buffer'
  )
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const actualChanges = [];
  for (let index = 0; index < changeFields.length; ) {
    const status = changeFields[index++];
    if (/^[RC]/.test(status)) {
      actualChanges.push({
        status,
        oldPath: changeFields[index++],
        path: changeFields[index++],
      });
    } else {
      actualChanges.push({ status, path: changeFields[index++] });
    }
  }
  assertEqual(actualChanges, scenario.observed.changedFiles, `${scenario.id} changed files`);

  const actualTests = actualChanges
    .map(({ path }) => path)
    .filter((path) => /\.test(?:-d)?\.tsx?$/.test(path));
  assertEqual(actualTests, scenario.observed.changedTests, `${scenario.id} changed tests`);

  const changedPaths = new Set(actualChanges.map(({ path }) => path));
  const changedTests = new Set(actualTests);
  for (const item of scenario.groundTruth.affectedFiles) {
    if (!item.basis || !item.rationale) {
      fail(`${scenario.id}: affected file lacks basis or rationale`);
    }
    if (!changedPaths.has(item.path)) {
      fail(`${scenario.id}: affected file is not changed: ${item.path}`);
    }
    assertPathAt(item.path, scenario.commit.head, scenario.id);
  }
  for (const item of scenario.groundTruth.owedTests) {
    if (!item.basis || !item.rationale) {
      fail(`${scenario.id}: owed test lacks basis or rationale`);
    }
    if (!changedTests.has(item.path)) {
      fail(`${scenario.id}: owed test is not an observed changed test: ${item.path}`);
    }
    assertPathAt(item.path, scenario.commit.head, scenario.id);
  }
  for (const item of scenario.groundTruth.explicitNegatives) {
    if (changedPaths.has(item.path)) {
      fail(`${scenario.id}: negative path is changed: ${item.path}`);
    }
    if (!item.rationale) {
      fail(`${scenario.id}: negative path lacks rationale: ${item.path}`);
    }
    assertPathAt(item.path, scenario.commit.base, scenario.id);
    assertPathAt(item.path, scenario.commit.head, scenario.id);
  }
  if (
    scenario.kind === 'negative' &&
    (scenario.groundTruth.affectedFiles.length !== 0 ||
      scenario.groundTruth.owedTests.length !== 0)
  ) {
    fail(`${scenario.id}: negative controls must have empty impact sets`);
  }
  if (
    scenario.kind === 'positive' &&
    (scenario.groundTruth.affectedFiles.length === 0 ||
      scenario.groundTruth.owedTests.length === 0)
  ) {
    fail(`${scenario.id}: positive scenarios require affected files and owed tests`);
  }

  const expectedPatch = git(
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
    'buffer'
  );
  const patchPath = join(runtimeRoot, 'patches', `${scenario.id}.patch`);
  if (!existsSync(patchPath)) {
    fail(`${scenario.id}: materialized patch is missing`);
  }
  assertEqual(
    createHash('sha256').update(readFileSync(patchPath)).digest('hex'),
    createHash('sha256').update(expectedPatch).digest('hex'),
    `${scenario.id} patch digest`
  );
}

const license = git([
  'show',
  `${manifest.upstream.sourcePin}:${manifest.upstream.license.path}`,
]);
assertEqual(
  createHash('sha256').update(license).digest('hex'),
  manifest.upstream.license.sha256,
  'upstream license digest'
);
const materializedLicensePath = join(runtimeRoot, 'UPSTREAM_LICENSE.md');
if (!existsSync(materializedLicensePath)) {
  fail('materialized upstream license is missing');
}
assertEqual(
  createHash('sha256')
    .update(readFileSync(materializedLicensePath))
    .digest('hex'),
  manifest.upstream.license.sha256,
  'materialized upstream license digest'
);
assertEqual(
  git(['remote', 'get-url', 'origin']).trim(),
  manifest.upstream.repository,
  'upstream remote'
);
for (const sha of requiredCommits) {
  assertEqual(
    git(['rev-parse', `refs/patchproof/${sha}`]).trim(),
    sha,
    `durable ref ${sha}`
  );
}

const acquisitionPath = join(runtimeRoot, 'acquisition.json');
if (!existsSync(acquisitionPath)) {
  fail('acquisition record is missing');
}
const acquisition = JSON.parse(readFileSync(acquisitionPath, 'utf8'));
assertEqual(acquisition.benchmark, manifest.benchmark, 'acquisition benchmark');
assertEqual(
  acquisition.repository,
  manifest.upstream.repository,
  'acquisition repository'
);
assertEqual(
  acquisition.sourcePin,
  manifest.upstream.sourcePin,
  'acquisition source pin'
);
assertEqual(acquisition.license, manifest.upstream.license, 'acquisition license');
assertEqual(
  acquisition.commits,
  [...requiredCommits].sort(),
  'acquisition commits'
);
assertEqual(
  acquisition.patches,
  manifest.scenarios.map(({ id, commit }) => ({
    id,
    base: commit.base,
    head: commit.head,
    path: `patches/${id}.patch`,
  })),
  'acquisition patches'
);

const positive = manifest.scenarios.filter(({ kind }) => kind === 'positive').length;
const negative = manifest.scenarios.length - positive;
process.stdout.write(
  `Verified ${manifest.scenarios.length} scenarios (${positive} positive, ${negative} negative), exact commits, diffs, paths, tests, and MIT license.\n`
);
