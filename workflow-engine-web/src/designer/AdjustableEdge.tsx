import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  EdgeLabelRenderer, getBezierPath, getSmoothStepPath, getStraightPath, Position,
  type EdgeProps,
} from '@xyflow/react';
import { getEdgeShape, type EdgeShape, type Waypoint } from './edgeStyles';

/**
 * ProcessOn-style elastic edges:
 *  - press anywhere on the line and drag → a control point is created right
 *    under the cursor and the line stretches like a rubber band
 *  - selected edges show grips on every control point; drag to reshape,
 *    double-click to remove
 *  - the routed path is a Catmull-Rom spline through
 *    [source, ...waypoints, target], so dragging is always smooth
 *
 * Before the first drag the preset shape (curve/rounded/elbow/straight) is
 * rendered as-is. On selection we sample two *virtual* grips from the actual
 * SVG path, so grabbing one never makes the line jump. Geometry lives in
 * `data.waypoints` and survives draft save/load; YAML export ignores it.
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
  waypoints?: Waypoint[];
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

/** Catmull-Rom spline through the given points, emitted as cubic Béziers. */
function smoothPath(pts: Waypoint[]): string {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`;
  }
  return d;
}

type Props = EdgeProps & { data?: AdjustableEdgeData };

export default function AdjustableEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition = Position.Right, targetPosition = Position.Left,
  markerEnd, style, data, selected, interactionWidth,
}: Props) {
  const shape = getEdgeShape({ data });
  const waypoints: Waypoint[] = data?.waypoints || [];
  const routed = waypoints.length > 0;

  let path: string, labelX: number, labelY: number;
  if (routed) {
    const pts = [{ x: sourceX, y: sourceY }, ...waypoints, { x: targetX, y: targetY }];
    path = smoothPath(pts);
    const mid = pts[Math.floor(pts.length / 2)];
    const a = pts[Math.floor((pts.length - 1) / 2)];
    const b = pts[Math.ceil((pts.length - 1) / 2)];
    labelX = (a.x + b.x) / 2; labelY = (a.y + b.y) / 2;
    void mid;
  } else if (shape === 'straight') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  } else if (shape === 'default') {
    const curvature = clamp(data?.bend?.curvature ?? 0.25, 0.05, 1);
    [path, labelX, labelY] = getBezierPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, curvature,
    });
  } else {
    const offset = clamp(data?.bend?.offset ?? 20, 8, 120);
    const stepPosition = clamp(data?.bend?.stepPosition ?? 0.5, 0.1, 0.9);
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: shape === 'smoothstep' ? Math.min(offset / 2, 20) : 0,
      offset, stepPosition,
    });
  }

  // Sample two grips from the *rendered* path so virtual handles sit exactly
  // on the line. Materialising them on first drag keeps the shape continuous.
  const pathRef = useRef<SVGPathElement>(null);
  const [virtualPoints, setVirtualPoints] = useState<Waypoint[]>([]);
  useLayoutEffect(() => {
    if (!selected || routed) { setVirtualPoints([]); return; }
    const el = pathRef.current;
    if (!el) return;
    try {
      const len = el.getTotalLength();
      if (!len) return;
      setVirtualPoints([1 / 3, 2 / 3].map(t => {
        const p = el.getPointAtLength(len * t);
        return { x: p.x, y: p.y };
      }));
    } catch { /* jsdom / non-SVG environment */ }
  }, [selected, routed, path]);

  const grips = routed ? waypoints : virtualPoints;

  // ── Grab: either the line body (insert at cursor) or an existing grip ──
  const grab = useCallback((mode: 'insert' | 'handle', e: React.PointerEvent, index?: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-grab', {
      detail: {
        id, mode, index,
        clientX: e.clientX, clientY: e.clientY,
        sourceX, sourceY, targetX, targetY,
        waypoints, virtualPoints,
      },
    }));
  }, [id, sourceX, sourceY, targetX, targetY, waypoints, virtualPoints]);

  const removePoint = useCallback((index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-point-remove', { detail: { id, index } }));
  }, [id]);

  const at = (x: number, y: number): React.CSSProperties => ({
    transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
    pointerEvents: 'all',
  });

  return (
    <>
      {/* Visible line — ref used to sample virtual grips */}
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
        style={{ cursor: 'grab', pointerEvents: 'stroke' }}
        onPointerDown={e => grab('insert', e)}
      />
      {selected && grips.length > 0 && (
        <EdgeLabelRenderer>
          {grips.map((wp, i) => (
            <div key={`wp-${i}`} className="nodrag nopan absolute" style={{ ...at(wp.x, wp.y), zIndex: 1002 }}
              title="拖动拉伸连线 · 双击删除控制点">
              <div
                data-edge-waypoint={i}
                onPointerDown={e => grab('handle', e, i)}
                onDoubleClick={e => removePoint(i, e)}
                className="w-3 h-3 rounded-full cursor-grab active:cursor-grabbing
                           bg-indigo-400 border-2 border-white shadow-[0_0_8px_rgba(129,140,248,0.9)]
                           hover:bg-indigo-300 hover:scale-125 transition-transform"
              />
            </div>
          ))}
        </EdgeLabelRenderer>
      )}
    </>
  );
}
