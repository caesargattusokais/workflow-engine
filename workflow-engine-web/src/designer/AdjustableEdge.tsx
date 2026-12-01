import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  EdgeLabelRenderer, getSmoothStepPath, getStraightPath, Position,
  type EdgeProps,
} from '@xyflow/react';
import { getEdgeShape, type EdgeShape, type Waypoint } from './edgeStyles';

/**
 * One freely draggable control point per edge — no direction constraints:
 *
 *  - curve:         the line becomes a smooth bow passing through the point
 *  - rounded/elbow: the line becomes a corner at the point (rounded or sharp)
 *  - straight:      nothing to adjust — no grip and no drag
 *
 * The point is stored in flow coordinates in `data.bend.point`, so it
 * round-trips through drafts. Before the first drag a single virtual grip is
 * sampled from the rendered path; the grip snaps to the cursor from then on.
 * Double-click the grip to clear it. YAML export ignores this visual data.
 */
export interface BendConfig {
  point?: Waypoint;
  /** Legacy parameters — honoured until a point is dragged. */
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

/**
 * ReactFlow's getBezierPath ignores `curvature` for forward connections, so
 * emit the default cubic ourselves. Control points extend along the
 * connection axis by curvature * span; 0.25 matches the built-in S-curve.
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

/** Quadratic Bézier whose midpoint is exactly the dragged control point. */
function bowedPath(sx: number, sy: number, tx: number, ty: number, p: Waypoint): [string, number, number] {
  const cx = 2 * p.x - (sx + tx) / 2;
  const cy = 2 * p.y - (sy + ty) / 2;
  return [`M${sx},${sy} Q${cx},${cy} ${tx},${ty}`, p.x, p.y];
}

/** Polyline source → point → target, optionally with a small rounding at the corner. */
function cornerPath(
  sx: number, sy: number, tx: number, ty: number, p: Waypoint, rounded: boolean,
): [string, number, number] {
  if (!rounded) return [`M${sx},${sy} L${p.x},${p.y} L${tx},${ty}`, p.x, p.y];
  const d1 = Math.hypot(p.x - sx, p.y - sy) || 1;
  const d2 = Math.hypot(tx - p.x, ty - p.y) || 1;
  const r = Math.min(14, d1 / 3, d2 / 3);
  const ax = p.x - (p.x - sx) / d1 * r, ay = p.y - (p.y - sy) / d1 * r;
  const bx = p.x + (tx - p.x) / d2 * r, by = p.y + (ty - p.y) / d2 * r;
  return [
    `M${sx},${sy} L${ax},${ay} Q${p.x},${p.y} ${bx},${by} L${tx},${ty}`,
    p.x, p.y,
  ];
}

export default function AdjustableEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition = Position.Right, targetPosition = Position.Left,
  markerEnd, style, data, selected, interactionWidth,
}: Props) {
  const shape = getEdgeShape({ data });
  const adjustable = shape !== 'straight';
  const bend: BendConfig = data?.bend || {};
  const point = bend.point;

  let path: string, labelX: number, labelY: number;
  if (shape === 'straight') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else if (shape === 'default') {
    if (point) {
      [path, labelX, labelY] = bowedPath(sourceX, sourceY, targetX, targetY, point);
    } else {
      const curvature = clamp(bend.curvature ?? 0.25, 0.05, 1);
      const vertical = sourcePosition === Position.Top || sourcePosition === Position.Bottom;
      [path, labelX, labelY] = curvedPath(sourceX, sourceY, targetX, targetY, curvature, vertical);
    }
  } else if (point) {
    [path, labelX, labelY] = cornerPath(sourceX, sourceY, targetX, targetY, point, shape === 'smoothstep');
  } else {
    const offset = clamp(bend.offset ?? 20, 8, 120);
    const stepPosition = clamp(bend.stepPosition ?? 0.5, 0.1, 0.9);
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: shape === 'smoothstep' ? Math.min(offset / 2, 20) : 0,
      offset, stepPosition,
    });
  }

  // A real point is the grip. Otherwise sample one virtual grip from the
  // rendered path so the first drag starts exactly on the line.
  const pathRef = useRef<SVGPathElement>(null);
  const [virtualPoint, setVirtualPoint] = useState<Waypoint | null>(null);
  useLayoutEffect(() => {
    if (!selected || !adjustable || point) return;
    const el = pathRef.current;
    if (!el) return;
    try {
      const len = el.getTotalLength();
      if (!len) return;
      const p = el.getPointAtLength(len / 2);
      setVirtualPoint({ x: p.x, y: p.y });
    } catch { /* jsdom / non-SVG environment */ }
  }, [selected, adjustable, point, path]);
  const grip = point || virtualPoint;

  // ── Grab: line body or the single grip ──
  const grab = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !adjustable) return;
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-grab', {
      detail: { id, shape, clientX: e.clientX, clientY: e.clientY },
    }));
  }, [id, shape, adjustable]);

  const clear = useCallback((e: React.MouseEvent) => {
    if (!adjustable) return;
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-point-clear', { detail: { id } }));
  }, [id, adjustable]);

  const at = (x: number, y: number): React.CSSProperties => ({
    transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
    pointerEvents: 'all',
  });

  return (
    <>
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
      {selected && adjustable && grip && (
        <EdgeLabelRenderer>
          <div className="nodrag nopan absolute" style={{ ...at(grip.x, grip.y), zIndex: 1002 }}
            title="拖到任意方向改变走线 · 双击恢复默认">
            <div
              data-edge-grip={id}
              onPointerDown={grab}
              onDoubleClick={clear}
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
