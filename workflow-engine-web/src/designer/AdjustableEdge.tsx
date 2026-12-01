import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  EdgeLabelRenderer, getSmoothStepPath, getStraightPath, Position,
  type EdgeProps,
} from '@xyflow/react';
import { getEdgeShape, type EdgeShape, type Waypoint } from './edgeStyles';

/**
 * Adjustable edges: one grip starts the gesture, more can be pulled out of a
 * segment — but each shape keeps its own geometry:
 *
 *  - default (curve):    stays a smooth S-shaped cubic Bézier; ONE point only
 *                        (the bulge), so adding corners can't flatten the S.
 *  - smoothstep / step:  stay ORTHOGONAL polylines (horizontal + vertical
 *                        segments only). Drag a faint "+" on a segment to
 *                        pull a new corner out; every corner stays gridded.
 *  - straight:           no grip — nothing to adjust.
 *
 * Anti-clutter rules (the whole point of "smart reveal"):
 *   • nothing is shown when the edge is not selected
 *   • the visible grips are small and semi-transparent
 *   • "+" insert markers appear only while hovering a selected line
 *   • hard cap of MAX_CORNERS corners; at the cap the markers disappear
 *   • double-click a grip removes it (last one clears the whole bend)
 *
 * Points live in flow coordinates in `data.bend.points`, so they round-trip
 * through drafts. `data.bend.point` (the previous single-point format) is
 * still read for old drafts. YAML export ignores this visual data.
 */
export const MAX_CORNERS = 4;

export interface BendConfig {
  points?: Waypoint[];
  /** Legacy single-point format, honoured until the edge is edited. */
  point?: Waypoint;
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

function bendPoints(bend: BendConfig): Waypoint[] {
  if (Array.isArray(bend.points) && bend.points.length) return bend.points;
  if (bend.point) return [bend.point];
  return [];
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
 * Curve keeps its S-shaped cubic Bézier. The single point shifts both control
 * points by 4/3 the offset so the curve's midpoint lands exactly on it while
 * the axial `off` term preserves the characteristic S inflection.
 */
function curvedThroughPoint(
  sx: number, sy: number, tx: number, ty: number,
  p: Waypoint, curvature: number, vertical: boolean,
): [string, number, number] {
  const span = vertical ? Math.abs(ty - sy) : Math.abs(tx - sx);
  const off = span * curvature * 2;
  const dx = p.x - (sx + tx) / 2;
  const dy = p.y - (sy + ty) / 2;
  const k = 4 / 3; // 0.75 * k = 1 ⇒ Bézier midpoint == p
  const [c1x, c1y, c2x, c2y] = vertical
    ? [sx + dx * k, sy + off + dy * k, tx + dx * k, ty - off + dy * k]
    : [sx + off + dx * k, sy + dy * k, tx - off + dx * k, ty + dy * k];
  return [`M${sx},${sy} C${c1x},${c1y} ${c2x},${c2y} ${tx},${ty}`, p.x, p.y];
}

/**
 * Build the vertices of an orthogonal route through the given corners.
 *
 * Corners are visited in their STORED (insertion) order — never sorted by
 * coordinate. Sorting was the bug behind "dragging a corner backwards makes
 * the line乱跳": when one corner crossed another, their sort order flipped
 * and the entire route reshuffled at once. In insertion order, moving one
 * corner only reshapes its two adjacent segments, which is the predictable
 * ProcessOn-style behaviour users expect.
 *
 * Each corner is a step: advance along the primary axis to the corner, then
 * along the secondary axis. The final stub lets the line enter the target
 * handle cleanly. Consecutive duplicate points are dropped.
 */
function orthogonalVertices(
  sx: number, sy: number, tx: number, ty: number,
  corners: Waypoint[], vertical: boolean, gap = 20,
): Array<[number, number]> {
  const dir = vertical ? (ty >= sy ? 1 : -1) : (tx >= sx ? 1 : -1);
  const pts: Array<[number, number]> = [[sx, sy]];
  if (vertical) {
    let cx = sx;
    for (const p of corners) {
      pts.push([cx, p.y]);
      pts.push([p.x, p.y]);
      cx = p.x;
    }
    const stubY = ty - dir * gap;
    pts.push([cx, stubY]);
    pts.push([tx, stubY]);
    pts.push([tx, ty]);
  } else {
    let cy = sy;
    for (const p of corners) {
      pts.push([p.x, cy]);
      pts.push([p.x, p.y]);
      cy = p.y;
    }
    const stubX = tx - dir * gap;
    pts.push([stubX, cy]);
    pts.push([stubX, ty]);
    pts.push([tx, ty]);
  }
  return pts.filter((pt, i) => i === 0
    || Math.abs(pt[0] - pts[i - 1][0]) > 0.01 || Math.abs(pt[1] - pts[i - 1][1]) > 0.01);
}

/** Orthogonal polyline through the vertices; optional rounded corners. */
function polylinePath(pts: Array<[number, number]>, radius: number): string {
  if (pts.length < 2) return '';
  if (radius <= 0 || pts.length < 3) {
    return `M${pts[0][0]},${pts[0][1]}`
      + pts.slice(1).map(q => ` L${q[0]},${q[1]}`).join('');
  }
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1], cur = pts[i], next = pts[i + 1];
    const d1 = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) || 1;
    const d2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1;
    const r = Math.min(radius, d1 / 2, d2 / 2);
    const ax = cur[0] - (cur[0] - prev[0]) / d1 * r;
    const ay = cur[1] - (cur[1] - prev[1]) / d1 * r;
    const bx = cur[0] + (next[0] - cur[0]) / d2 * r;
    const by = cur[1] + (next[1] - cur[1]) / d2 * r;
    d += ` L${ax},${ay} Q${cur[0]},${cur[1]} ${bx},${by}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last[0]},${last[1]}`;
}

export default function AdjustableEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition = Position.Right, targetPosition = Position.Left,
  markerEnd, style, data, selected, interactionWidth,
}: Props) {
  const shape = getEdgeShape({ data });
  const adjustable = shape !== 'straight';
  const elbow = shape === 'smoothstep' || shape === 'step';
  const bend: BendConfig = data?.bend || {};
  const corners = bendPoints(bend);
  const vertical = sourcePosition === Position.Top || sourcePosition === Position.Bottom;

  const vertices = elbow
    ? orthogonalVertices(sourceX, sourceY, targetX, targetY, corners, vertical)
    : [];

  let path: string;
  if (shape === 'straight') {
    [path] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else if (shape === 'default') {
    const curvature = clamp(bend.curvature ?? 0.25, 0.05, 1);
    const p = corners[0];
    [path] = p
      ? curvedThroughPoint(sourceX, sourceY, targetX, targetY, p, curvature, vertical)
      : curvedPath(sourceX, sourceY, targetX, targetY, curvature, vertical);
  } else if (corners.length) {
    path = polylinePath(vertices, shape === 'smoothstep' ? 12 : 0);
  } else {
    const offset = clamp(bend.offset ?? 20, 8, 120);
    const stepPosition = clamp(bend.stepPosition ?? 0.5, 0.1, 0.9);
    [path] = getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: shape === 'smoothstep' ? Math.min(offset / 2, 20) : 0,
      offset, stepPosition,
    });
  }

  // Before the first drag, sample one virtual grip off the rendered path so
  // the first gesture starts exactly on the line without changing its shape.
  const pathRef = useRef<SVGPathElement>(null);
  const [virtualPoint, setVirtualPoint] = useState<Waypoint | null>(null);
  useLayoutEffect(() => {
    if (!selected || !adjustable || corners.length) return;
    const el = pathRef.current;
    if (!el) return;
    try {
      const len = el.getTotalLength();
      if (!len) return;
      const p = el.getPointAtLength(len / 2);
      setVirtualPoint({ x: p.x, y: p.y });
    } catch { /* jsdom / non-SVG environment */ }
  }, [selected, adjustable, corners.length, path]);

  const grips = corners.length ? corners : (virtualPoint ? [virtualPoint] : []);
  const hasVirtual = corners.length === 0;

  // Hover-driven reveal, with a short grace period so the cursor can travel
  // from the line to a "+" marker without the markers vanishing mid-gesture.
  const [hovered, setHovered] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showInserts = useCallback(() => {
    if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
    setHovered(true);
  }, []);
  const hideInserts = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setHovered(false), 600);
  }, []);

  // Candidate insertion points: midpoints of the long segments only, so tiny
  // stubs near the handles never sprout a marker.
  const insertAt: Array<{ x: number; y: number; index: number }> = [];
  if (elbow && selected && hovered && corners.length < MAX_CORNERS && vertices.length >= 2) {
    for (let i = 0; i < vertices.length - 1; i++) {
      const a = vertices[i], b = vertices[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 45) continue;
      insertAt.push({ x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, index: i });
    }
  }

  const emitGrab = (mode: 'move' | 'insert' | 'set', index?: number, e?: React.PointerEvent,
    immediate = false) => {
    if (!e || e.button !== 0 || !adjustable) return;
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-grab', {
      detail: { id, shape, clientX: e.clientX, clientY: e.clientY, mode, index, immediate },
    }));
  };

  const onBodyDown = (e: React.PointerEvent) => {
    // Curve has a single bulge: dragging the body moves it. Elbow pulls a new
    // corner out at the cursor (subject to the cap in FlowCanvas).
    emitGrab(elbow ? 'insert' : 'set', undefined, e);
  };

  const clear = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-point-clear', { detail: { id } }));
  }, [id]);

  const deleteOne = useCallback((e: React.MouseEvent, index: number) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-point-delete', { detail: { id, index } }));
  }, [id]);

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
      {/* Wide transparent hit area: pressing the line starts the gesture */}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={interactionWidth ?? 20}
        className="react-flow__edge-interaction"
        style={{ cursor: adjustable ? 'grab' : 'default', pointerEvents: 'stroke' }}
        onPointerDown={onBodyDown}
        onPointerEnter={showInserts}
        onPointerLeave={hideInserts}
      />
      {selected && adjustable && (
        <EdgeLabelRenderer>
          {grips.map((p, i) => (
            <div key={`g${i}`} className="nodrag nopan absolute"
              style={{ ...at(p.x, p.y), zIndex: 1002 }}
              onPointerEnter={showInserts}
              onPointerLeave={hideInserts}
              title={hasVirtual ? '拖到任意方向调整走线（保持线型特性）· 双击恢复默认'
                : '拖动调整此拐点 · 双击删除该拐点'}>
              <div
                data-edge-grip={`${id}:${i}`}
                onPointerDown={(e) => emitGrab(
                  hasVirtual ? (elbow ? 'insert' : 'set') : 'move', i, e)}
                onDoubleClick={(e) => deleteOne(e, i)}
                className="w-2.5 h-2.5 rounded-full cursor-grab active:cursor-grabbing
                           bg-indigo-400/80 border-2 border-white/90 shadow-[0_0_6px_rgba(129,140,248,0.7)]
                           hover:bg-indigo-300 hover:scale-125 transition-transform"
              />
            </div>
          ))}
          {insertAt.map((m) => (
            <div key={`i${m.index}`} className="nodrag nopan absolute"
              style={{ ...at(m.x, m.y), zIndex: 1001 }}
              onPointerEnter={showInserts}
              onPointerLeave={hideInserts}
              title="拖出一个新拐点">
              <div
                data-edge-insert={`${id}:${m.index}`}
                onPointerDown={(e) => emitGrab('insert', m.index, e, true)}
                className="w-3.5 h-3.5 rounded-full flex items-center justify-center
                           cursor-crosshair bg-gray-900/70 border border-indigo-400/70
                           text-indigo-300 text-[11px] leading-none opacity-60 hover:opacity-100"
              >+</div>
            </div>
          ))}
        </EdgeLabelRenderer>
      )}
    </>
  );
}
