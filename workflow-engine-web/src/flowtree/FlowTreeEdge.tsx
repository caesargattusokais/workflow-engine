import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, getStraightPath, type EdgeProps } from '@xyflow/react';

/**
 * Read-only presentation edge for the Flow Tree page.
 *
 * Inspired by the reference design: hairline strokes in a soft blue, a small
 * open arrowhead, and a slow animated dash that gives the tree a "flowing"
 * feel. Semantic edge types keep a subtle distinction (dashed for
 * conditional/exception/timeout/default) but stay inside the calm blue
 * palette instead of the designer's loud semantic colours.
 */

const PALETTE = {
  solid: 'var(--ft-line-solid)', // direct / result — soft blue hairline
  dashed: 'var(--ft-line-soft)', // conditional / default
  alert: 'var(--ft-line-alert)', // exception / timeout — muted rose, still calm
};

function edgeLook(edgeType?: string) {
  switch (edgeType) {
    case 'result': return { stroke: PALETTE.solid, dash: undefined };
    case 'conditional': return { stroke: PALETTE.dashed, dash: '5 4' };
    case 'default': return { stroke: PALETTE.dashed, dash: '3 4' };
    case 'exception': return { stroke: PALETTE.alert, dash: '5 4' };
    case 'timeout': return { stroke: PALETTE.alert, dash: '6 4' };
    default: return { stroke: PALETTE.solid, dash: undefined };
  }
}

export default function FlowTreeEdge({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  markerEnd, data, label,
}: EdgeProps) {
  const shape = (data?.edgeShape as string) || 'smoothstep';
  const edgeType = data?.edgeType as string | undefined;
  const look = edgeLook(edgeType);

  let path: string, labelX: number, labelY: number;
  if (shape === 'straight') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else if (shape === 'default') {
    [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  } else {
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: shape === 'step' ? 0 : 10, offset: 22,
    });
  }

  const showLabel = !!label && typeof label === 'string';
  return (
    <>
      {/* solid base — now a confident stroke, not a hairline */}
      <BaseEdge id={id} path={path} markerEnd={markerEnd}
        style={{ stroke: look.stroke, strokeWidth: 2.2, strokeDasharray: look.dash }} />
      {/* animated flow overlay — a moving dash riding on top of the line */}
      <path d={path} fill="none" pointerEvents="none"
        className="ft-flow" style={{ stroke: 'var(--ft-flow)', strokeWidth: 2.4, strokeDasharray: '3 14', opacity: 0.95 }} />
      {showLabel && (
        <EdgeLabelRenderer>
          <div className="absolute px-1.5 py-0.5 rounded text-[9px] ft-edge-label shadow-sm"
            style={{
              transform: `translate(-50%,-50%) translate(${labelX}px,${labelY}px)`, pointerEvents: 'none',
              background: 'var(--ft-card)', color: 'var(--ft-ink)', border: '1px solid var(--ft-border)',
            }}>
            {label as string}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
