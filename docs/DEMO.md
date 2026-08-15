# Three-minute demo

## Before recording

```bash
./infra/bootstrap-hydradb.sh
docker compose --env-file hydradb-data/compose.env --profile app up --build -d
./infra/hydradb-smoke.sh
```

Open <http://localhost:5173>. Keep a terminal ready for health and evaluation
commands. Use the repository and patch bundled with the demo rather than a
network-dependent repository.

## 0:00-0:30 - the problem

Show a small AI-generated patch. Explain that a text diff does not reveal every
caller, entrypoint, configuration dependency, or test that can make the patch
unsafe. PatchDocket turns the patch into a review contract: context the reviewer
must inspect and tests the patch must pass.

## 0:30-1:05 - build the code graph

Ingest the demo repository. Point out the resulting counts, then show that
PatchDocket records source-backed files, symbols, entrypoints, configuration
reads, types, and tests as graph nodes. Calls, imports, inheritance, type
references, startup/route registration, configuration, and test coverage become
typed edges. Emphasize that HydraDB is the queryable retrieval layer, not a
decorative graph view.

## 1:05-2:10 - analyze the patch

Submit the bundled diff. Walk through:

1. changed symbols mapped from diff ranges;
2. ranked context obligations with the complete evidence path back to each
   changed symbol;
3. test obligations with runnable commands and graph paths;
4. unsupported changes, if present, rather than invented certainty.

Open one obligation and read its path aloud from the affected caller or test to
the changed symbol. Change the traversal depth once to demonstrate HydraDB's
native bounded path retrieval, not a hard-coded list.

Then call `POST /v1/context-pack` for the same patch and show its stable ETag,
budgeted snippets, runnable tests, and exact evidence paths. This is the artifact
an IDE assistant consumes instead of an unstructured list of similar files.

## 2:10-2:40 - prove persistence and health

Run:

```bash
./infra/hydradb-smoke.sh
curl --fail --silent http://localhost:3001/health
```

The first command checks HydraDB readiness, writes a uniquely identified node,
reads it back through the HTTP query API, verifies the returned value, and
removes it. The API health response shows whether the application can reach
HydraDB.

## 2:40-3:00 - evaluation and close

Show both checked-in reports. On the controlled suite, graph beats lexical
file/symbol recall while eliminating disconnected hits. On seven real Valibot
patches, graph and hybrid return no code for all three documentation/CI negative
controls, while lexical returns false-positive code and tests for all three.
Close with: PatchDocket does not claim to prove a patch correct; it makes the
static evidence and uncertainty inspectable, reproducible, and difficult for an
AI reviewer to skip.
