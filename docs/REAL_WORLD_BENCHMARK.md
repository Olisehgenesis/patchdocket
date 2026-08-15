# Real-world TypeScript benchmark

PatchProof's real-world corpus is seven historical patches from
[Valibot](https://github.com/open-circle/valibot), a maintained TypeScript
validation library distributed under the MIT license. The corpus is deliberately
small: it acquires only the exact Git objects needed for four behavior fixes and
three disconnected controls instead of vendoring an upstream checkout.

The machine-readable source of truth is
[`benchmarks/real-world/manifest.json`](../benchmarks/real-world/manifest.json).
It pins full base and head SHAs, upstream URLs and license digest, Git-observed
changes, curated impact expectations, and explicit negatives.

## Reproduce

Requirements are Git, network access for the first acquisition, and Node.js 22
or newer. From the PatchProof repository root:

```bash
node benchmarks/real-world/scripts/acquire.mjs
node benchmarks/real-world/scripts/verify.mjs
```

Acquisition creates ignored runtime data under
`benchmarks/real-world/.runtime/`:

- `repository/` contains exact shallow Git objects under durable local refs.
- `patches/<scenario>.patch` contains a full-index unified diff.
- `UPSTREAM_LICENSE.md` is the license at the pinned source commit.
- `acquisition.json` records the URL, pin, license, commits, and patch paths.

After the first successful acquisition, neither verification nor use of the
patches needs the network. To prove all required objects are local and
rematerialize without fetching:

```bash
node benchmarks/real-world/scripts/acquire.mjs --offline
```

The verifier fails on a missing object or path, a changed commit parent/date/
subject, drift in a changed-file or changed-test set, a patch digest mismatch,
an invalid negative, a remote mismatch, or license drift.

## Corpus

| Scenario | Type | Historical evidence | Expected source/test impact |
| --- | --- | --- | --- |
| `stringify-json-preserves-input` | Positive | [`62394c5`](https://github.com/open-circle/valibot/commit/62394c54f28ad7aa03bbe3e68287b98b71d8c48e) changes implementation and its regression suite | `stringifyJson.ts`; `stringifyJson.test.ts` |
| `prototype-colliding-keys` | Positive | [`1bd01c3`](https://github.com/open-circle/valibot/commit/1bd01c304657cd0809cc92694360b6cc60f700bf) fixes two distinct own-property checks | Both changed implementations and both maintainer regression suites |
| `stable-word-segmenter-cache-key` | Positive | [`a3beff9`](https://github.com/open-circle/valibot/commit/a3beff96ad65e5409cb9202c9d2b30f670b3cde3) changes cache identity and adds an `Intl.Segmenter` spy | `_getWordCount.ts`; its unit test |
| `json-pointer-definition-refs` | Positive | [`27ecfef`](https://github.com/open-circle/valibot/commit/27ecfefc2f8f1cfb625954c87a39d8a673772bdc) escapes `$ref` definition keys | Converter plus converter-level and public-API tests |
| `coding-agents-blog-post` | Negative | [`f30bd4a`](https://github.com/open-circle/valibot/commit/f30bd4a0a870f9cf17509cbbe7e77f8cf2be2837) adds one MDX blog post | Empty TypeScript source/test impact |
| `comparison-guide-metadata` | Negative | [`0058a02`](https://github.com/open-circle/valibot/commit/0058a0267641c67996c833c71dbc99303db9d822) edits one MDX guide | Empty TypeScript source/test impact |
| `workflow-token-permissions` | Negative | [`00b0bad`](https://github.com/open-circle/valibot/commit/00b0bad614d4359d4867bef856b719aa9e93c884) edits only workflow permissions | Empty TypeScript source/test impact |

## Evidence contract

The benchmark keeps facts and judgments separate:

- **Observed changed files/tests** come only from Git for each exact base/head
  pair. The verifier recomputes them.
- **Affected files** are curated inferences from changed, behavior-bearing
  TypeScript implementations, not every file in a patch. Each manifest entry
  gives its basis and rationale, and verification requires it to be in the diff.
- **Owed tests** are the regression tests upstream maintainers changed in the
  same accepted patch. This is strong historical evidence, but not dynamic
  coverage proof.
- **Explicit negatives** exist at both revisions, are absent from the patch,
  and are behaviorally unrelated. They make disconnected retrieval measurable.
- **Negative scenarios** have empty TypeScript source and unit-test expectations.
  They test whether retrieval invents code impact for website or CI-only work.

A PatchProof evaluation should analyze each materialized patch against its base
commit, compare returned affected files and owed tests with `groundTruth`, and
count any returned `explicitNegatives` as disconnected hits. Report positive and
negative scenarios separately; an empty expected set is not evidence of recall.

The checked-in evaluator performs that protocol end to end:

```bash
npm run build:packages
npm run evaluate:real-world -w @patchproof/evals
```

It materializes every base under `.runtime/checkouts/`, executes the production
analyzer, and compares lexical, depth-1 direct-reference, graph, and graph
without test-origin edges under equal budgets. Results are committed at
`evals/reports/real-world-retrieval.{json,md}`. A hybrid result is intentionally
absent because this revision has no production hybrid retriever.

## Why Valibot

At the pinned `f30bd4a` default-branch commit (2026-08-11), Valibot contains an
MIT license, TypeScript library and package code, colocated Vitest tests, and
recent accepted fixes. Its full Git pack was approximately 16 MiB when selected,
while exact shallow acquisition is smaller. The repository provides realistic
same-file, cross-file, and cross-package test obligations without requiring a
large vendored project.

## Limitations

- Ground truth is patch-derived expert judgment, not runtime coverage or a claim
  that the selected tests are exhaustive.
- Tests added or edited by maintainers can bias retrieval toward colocated names.
- The corpus covers one library, one test style, and seven patches; results must
  not be generalized to all TypeScript repositories.
- Documentation and workflow patches can have website or operational impact.
  They are negative only for the benchmark's TypeScript source/test scope.
- Acquisition depends on GitHub while objects are missing. GitHub could remove
  the repository despite immutable SHA and license pins.
- The scripts verify artifacts and labels but do not install or execute Valibot's
  historical dependencies. That avoids lockfile/toolchain drift but means this
  corpus does not claim dynamic test outcomes or performance measurements.
