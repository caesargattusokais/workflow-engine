import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  EdgeLabelRenderer, getSmoothStepPath, getStraightPath, Position,
  type EdgeProps,
} from '@xyflow/react';
import { getEdgeShape, type EdgeShape, type Waypoint } from './edgeStyles';

/**
 * Edges whose geometry is edited by dragging the line itself — with a
 * shape-specific meaning, matching the four preset line types:
 *
 *  - curve:        drag changes the Bézier curvature (the S-bend depth)
 *  - rounded/elbow: drag moves the elbow (stepPosition) and its distance
 *                   from the endpoints (offset)
 *  - straight:     no geometry to edit — no grip, no drag
 *
 * Selecting an edge reveals a single grip sampled from the *rendered* path
 * (at t=0.25 for curves, where curvature actually moves the point; at the
 * midpoint for elbows). Dragging it never makes the line jump because the
 * drag starts from the shape's current parameters. Geometry lives in
 * `data.bend` and survives draft save/load; YAML export ignores it.
 */
export interface BendConfig {
  curvature?: number;
  offset?: number;
  stepPosition?: number;
}

export interface AdjustableEdgeData extends Record<string, unknown> {
  edgeType?: string;
  edgeShape?: EdgeShape;
  bend?: BendConfig;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

type Props = EdgeProps & { data?: AdjustableEdgeData };

/** Where on the rendered path the grip sits for a given shape. */
function gripFraction(shape: EdgeShape): number {
  return shape === 'default' ? 0.25 : 0.5;
}

/**
 * ReactFlow's getBezierPath ignores `curvature` for forward connections
 * (`calculateControlOffset` returns 0.5 * distance when distance >= 0), so a
 * curvature grip built on it appears to do nothing. Emit the cubic ourselves:
 * control points extend along the connection axis by curvature * span. At the
 * default 0.25 this matches ReactFlow's built-in S-curve exactly.
 */
function curvedPath(
  sx: number, sy: number, tx: number, ty: number,
  curvature: number, vertical: boolean,
): [string, number, number] {
  const span = vertical ? Math.abs(ty - sy) : Math.abs(tx - sx);
  const off = span * curvature * 2;
  const d = vertical
    ? `M${sx},${sy} C${sx},${sy + off} ${tx},${ty - off} ${tx},${ty}`
    : `M${sx},${sy} C${sx + off},${sy} ${tx - off},${ty} ${tx},${ty}`;
  return [d, (sx + tx) / 2, (sy + ty) / 2];
}

export default function AdjustableEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition = Position.Right, targetPosition = Position.Left,
  markerEnd, style, data, selected, interactionWidth,
}: Props) {
  const shape = getEdgeShape({ data });
  const adjustable = shape !== 'straight';
  const bend: BendConfig = data?.bend || {};

  let path: string, labelX: number, labelY: number;
  if (shape === 'straight') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else if (shape === 'default') {
    const curvature = clamp(bend.curvature ?? 0.25, 0.05, 1);
    const vertical = sourcePosition === Position.Top || sourcePosition === Position.Bottom;
    [path, labelX, labelY] = curvedPath(sourceX, sourceY, targetX, targetY, curvature, vertical);
  } else {
    const offset = clamp(bend.offset ?? 20, 8, 120);
    const stepPosition = clamp(bend.stepPosition ?? 0.5, 0.1, 0.9);
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: shape === 'smoothstep' ? Math.min(offset / 2, 20) : 0,
      offset, stepPosition,
    });
  }

  // Sample a single virtual grip from the actual rendered path so the grip
  // always sits on the line and the first drag never jumps.
  const pathRef = useRef<SVGPathElement>(null);
  const [gripPoint, setGripPoint] = useState<Waypoint | null>(null);
  useLayoutEffect(() => {
    if (!selected || !adjustable) { setGripPoint(null); return; }
    const el = pathRef.current;
    if (!el) return;
    try {
      const len = el.getTotalLength();
      if (!len) return;
      const p = el.getPointAtLength(len * gripFraction(shape));
      setGripPoint({ x: p.x, y: p.y });
    } catch { /* jsdom / non-SVG environment */ }
  }, [selected, adjustable, shape, path]);

  // ── Grab: line body or the single grip — both map to shape parameters ──
  const grab = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !adjustable) return;
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-grab', {
      detail: {
        id, shape,
        clientX: e.clientX, clientY: e.clientY,
        sourceX, sourceY, targetX, targetY,
        bend,
      },
    }));
  }, [id, shape, adjustable, bend, sourceX, sourceY, targetX, targetY]);

  const at = (x: number, y: number): React.CSSProperties => ({
    transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
    pointerEvents: 'all',
  });

  return (
    <>
      {/* Visible line — ref used to sample the virtual grip */}
      <path
        ref={pathRef}
        id={id}
        className="react-flow__edge-path"
        d={path}
        markerEnd={markerEnd}
        style={style as React.CSSProperties}
      />
      {/* Wide transparent hit area: pressing anywhere on the line grabs it */}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={interactionWidth ?? 20}
        className="react-flow__edge-interaction"
        style={{ cursor: adjustable ? 'grab' : 'default', pointerEvents: 'stroke' }}
        onPointerDown={grab}
      />
      {selected && adjustable && gripPoint && (
        <EdgeLabelRenderer>
          <div className="nodrag nopan absolute" style={{ ...at(gripPoint.x, gripPoint.y), zIndex: 1002 }}
            title={shape === 'default'
              ? '拖动手柄改变弯曲程度'
              : '拖动手柄移动折点：横向改位置，纵向改距离'}>
            <div
              data-edge-grip={id}
              onPointerDown={grab}
              className="w-3 h-3 rounded-full cursor-grab active:cursor-grabbing
                         bg-indigo-400 border-2 border-white shadow-[0_0_8px_rgba(129,140,248,0.9)]
                         hover:bg-indigo-300 hover:scale-125 transition-transform"
            />
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
