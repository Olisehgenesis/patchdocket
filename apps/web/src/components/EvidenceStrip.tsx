import type { EvidencePath } from "@patchproof/shared";

/** Humanizes an EdgeKind like `READS_CONFIG` into `reads config`. */
export function relationLabel(kind: string): string {
  return kind.toLowerCase().replace(/_/g, " ");
}

/**
 * Renders a source-backed evidence path.
 *
 * `path.nodes` is ordered from the affected node — the entry point, config, or test that a
 * reviewer starts from — through to the changed symbol itself (`path.nodes.at(-1)`), matching
 * how the graph traversal builds these paths (see `packages/hydradb/src/traversal.ts`, which
 * always prepends the newly-reached node and keeps the changed root last). Each connector between
 * `nodes[i]` and `nodes[i+1]` is labelled with `edges[i]`, so the relation shown always describes
 * that specific step rather than an adjacent one.
 */
export function EvidenceStrip({ path }: { path: EvidencePath }) {
  const lastIndex = path.nodes.length - 1;
  const sourceLabel = path.nodes[0]?.label ?? "source";
  const changedLabel = path.nodes[lastIndex]?.label ?? "changed symbol";

  return (
    <ol
      className="evidence-strip"
      aria-label={`Evidence path: ${path.reason} (from ${sourceLabel} to changed symbol ${changedLabel})`}
    >
      {path.nodes.map((node, index) => {
        const isChanged = index === lastIndex;
        const nextEdge = path.edges[index];
        return (
          <li className={`evidence-step${isChanged ? " evidence-step--changed" : ""}`} key={node.id}>
            <span className={`node-mark node-mark--${node.kind}`}>{index + 1}</span>
            <span>
              <strong>{node.label}</strong>
              <small>{isChanged ? "changed" : node.kind}</small>
            </span>
            {index < lastIndex && (
              <span className="evidence-link">
                <span className="evidence-link__rule" aria-hidden="true" />
                <span className="evidence-link__label">
                  {nextEdge ? relationLabel(nextEdge.kind) : ""}
                </span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
