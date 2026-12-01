import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  EdgeLabelRenderer, getSmoothStepPath, getStraightPath, Position,
  type EdgeProps,
} from '@xyflow/react';
import { getEdgeShape, type EdgeShape, type Waypoint } from './edgeStyles';

/**
 * One freely draggable control point per edge — any direction, no axis limits.
 * Dragging RESHAPES the line while KEEPING each shape's own geometry:
 *
 *  - default (curve):    stays a smooth S-shaped cubic Bézier; the point only
 *                        shifts which way the bend bulges (never becomes a bow).
 *  - smoothstep / step:  stay ORTHOGONAL polylines (horizontal + vertical
 *                        segments only); the point sets the step corner.
 *                        Rounded softens the corners, step keeps them sharp.
 *  - straight:           no grip — nothing to adjust.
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

/**
 * Curve keeps its S-shaped cubic Bézier. The dragged point shifts both
 * control points by the same amount, so the curve still passes through the
 * point (t=0.5) but remains a smooth C-curve — never a single-arc bow. The
 * axial `off` term is preserved, which is what gives a `default` edge its
 * characteristic S inflection.
 */
function curvedThroughPoint(
  sx: number, sy: number, tx: number, ty: number,
  p: Waypoint, curvature: number, vertical: boolean,
): [string, number, number] {
  const span = vertical ? Math.abs(ty - sy) : Math.abs(tx - sx);
  const off = span * curvature * 2;
  const dx = p.x - (sx + tx) / 2;
  const dy = p.y - (sy + ty) / 2;
  // 4/3 makes the Bézier midpoint land exactly on p (see getPointAtLength(0.5)).
  const k = 4 / 3;
  const [c1x, c1y, c2x, c2y] = vertical
    ? [sx + dx * k, sy + off + dy * k, tx + dx * k, ty - off + dy * k]
    : [sx + off + dx * k, sy + dy * k, tx - off + dx * k, ty + dy * k];
  return [`M${sx},${sy} C${c1x},${c1y} ${c2x},${c2y} ${tx},${ty}`, p.x, p.y];
}

/** Orthogonal polyline through a set of points; optional rounded corners. */
function polylinePath(pts: Array<[number, number]>, radius: number): string {
  const clean = pts.filter((pt, i) => i === 0
    || Math.abs(pt[0] - pts[i - 1][0]) > 0.01 || Math.abs(pt[1] - pts[i - 1][1]) > 0.01);
  if (clean.length < 2) return '';
  if (radius <= 0 || clean.length < 3) {
    return `M${clean[0][0]},${clean[0][1]}`
      + clean.slice(1).map(q => ` L${q[0]},${q[1]}`).join('');
  }
  let d = `M${clean[0][0]},${clean[0][1]}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1], cur = clean[i], next = clean[i + 1];
    const d1 = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) || 1;
    const d2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1;
    const r = Math.min(radius, d1 / 2, d2 / 2);
    const ax = cur[0] - (cur[0] - prev[0]) / d1 * r;
    const ay = cur[1] - (cur[1] - prev[1]) / d1 * r;
    const bx = cur[0] + (next[0] - cur[0]) / d2 * r;
    const by = cur[1] + (next[1] - cur[1]) / d2 * r;
    d += ` L${ax},${ay} Q${cur[0]},${cur[1]} ${bx},${by}`;
  }
  const last = clean[clean.length - 1];
  return d + ` L${last[0]},${last[1]}`;
}

/**
 * Elbow / rounded edges keep their ORTHOGONAL geometry: every segment is
 * horizontal or vertical, and the flow exits/enters along the node handles.
 * The dragged point becomes the inner corner of a Z-shaped step. Only its
 * position is free — the segment directions are not, which is exactly what
 * distinguishes these shapes from the free-form curve.
 */
function orthogonalThroughPoint(
  sx: number, sy: number, tx: number, ty: number,
  p: Waypoint, vertical: boolean, rounded: boolean,
): [string, number, number] {
  const gap = 20; // short stub so the line enters the target handle cleanly
  const pts: Array<[number, number]> = vertical
    ? [[sx, sy], [sx, p.y], [p.x, p.y], [p.x, ty - gap], [tx, ty - gap], [tx, ty]]
    : [[sx, sy], [p.x, sy], [p.x, p.y], [tx - gap, p.y], [tx - gap, ty], [tx, ty]];
  return [polylinePath(pts, rounded ? 12 : 0), p.x, p.y];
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

  const vertical = sourcePosition === Position.Top || sourcePosition === Position.Bottom;
  let path: string, labelX: number, labelY: number;
  if (shape === 'straight') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else if (shape === 'default') {
    const curvature = clamp(bend.curvature ?? 0.25, 0.05, 1);
    if (point) {
      [path, labelX, labelY] = curvedThroughPoint(
        sourceX, sourceY, targetX, targetY, point, curvature, vertical);
    } else {
      [path, labelX, labelY] = curvedPath(sourceX, sourceY, targetX, targetY, curvature, vertical);
    }
  } else if (point) {
    [path, labelX, labelY] = orthogonalThroughPoint(
      sourceX, sourceY, targetX, targetY, point, vertical, shape === 'smoothstep');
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
            title="拖到任意方向调整走线（保持线型特性）· 双击恢复默认">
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
