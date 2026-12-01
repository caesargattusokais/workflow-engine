import { useCallback, useRef } from 'react';
import {
  BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath,
  getStraightPath, Position,
  type EdgeProps,
} from '@xyflow/react';
import { getEdgeShape, type EdgeShape, type Waypoint } from './edgeStyles';

/**
 * Edge rendering with two levels of adjustment:
 *
 * 1. Free routing (ProcessOn-style): once `data.waypoints` is non-empty the
 *    path always follows those points, regardless of the preset shape. A
 *    selected edge shows a grip on every waypoint (drag to move), a "+" on
 *    every segment (click to insert a bend) and double-click removes one.
 * 2. Preset shapes (curve / rounded / elbow / straight): a single grip that
 *    adjusts the built-in geometry (curvature or bend offset/position).
 *
 * All geometry lives in `data` (bend / waypoints) so it round-trips through
 * drafts — which persist the full graph JSON — while YAML export ignores it.
 */
export interface BendConfig {
  curvature?: number;    // bezier
  offset?: number;       // smoothstep / step — distance from endpoint to bend
  stepPosition?: number; // 0..1 where the bend occurs
}

export interface AdjustableEdgeData extends Record<string, unknown> {
  edgeType?: string;
  edgeShape?: EdgeShape;
  bend?: BendConfig;
  waypoints?: Waypoint[];
}

export const DEFAULT_BEND: Required<BendConfig> = {
  curvature: 0.25,
  offset: 20,
  stepPosition: 0.5,
};

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

/** Build a polyline through the two endpoints and every waypoint. */
function freePath(sx: number, sy: number, wps: Waypoint[], tx: number, ty: number): [string, number, number] {
  const pts: Waypoint[] = [{ x: sx, y: sy }, ...wps, { x: tx, y: ty }];
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x},${p.y}`).join(' ');
  const mid = pts[Math.floor(pts.length / 2)];
  // Prefer a point that actually lies on the polyline for the label.
  const a = pts[Math.floor((pts.length - 1) / 2)];
  const b = pts[Math.ceil((pts.length - 1) / 2)];
  return [d, (a.x + b.x) / 2, (a.y + b.y) / 2];
}

type Props = EdgeProps & { data?: AdjustableEdgeData };

export default function AdjustableEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition = Position.Right, targetPosition = Position.Left,
  markerEnd, style, data, selected, interactionWidth,
}: Props) {
  const shape = getEdgeShape({ data });
  const waypoints = data?.waypoints || [];
  const free = waypoints.length > 0;

  let path: string, labelX: number, labelY: number;
  let handleX = 0, handleY = 0;

  if (free) {
    [path, labelX, labelY] = freePath(sourceX, sourceY, waypoints, targetX, targetY);
  } else if (shape === 'straight' || shape === 'free') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
    handleX = labelX; handleY = labelY;
  } else if (shape === 'default') {
    const curvature = clamp(data?.bend?.curvature ?? DEFAULT_BEND.curvature, 0.05, 1);
    [path, labelX, labelY] = getBezierPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      curvature,
    });
    const horizontal = sourcePosition === Position.Right || sourcePosition === Position.Left;
    if (horizontal) {
      handleX = (sourceX + targetX) / 2;
      handleY = (sourceY + targetY) / 2 + (sourceY - targetY) * curvature * 0.5;
    } else {
      handleX = (sourceX + targetX) / 2 + (sourceX - targetX) * curvature * 0.5;
      handleY = (sourceY + targetY) / 2;
    }
  } else {
    const offset = clamp(data?.bend?.offset ?? DEFAULT_BEND.offset, 8, 120);
    const stepPosition = clamp(data?.bend?.stepPosition ?? DEFAULT_BEND.stepPosition, 0.1, 0.9);
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: shape === 'smoothstep' ? Math.min(offset / 2, 20) : 0,
      offset,
      stepPosition,
    });
    const horizontal = sourcePosition === Position.Right || sourcePosition === Position.Left;
    if (horizontal) {
      handleX = sourceX + (targetX - sourceX) * stepPosition;
      handleY = Math.abs(targetY - sourceY) > offset * 2
        ? sourceY + (targetY - sourceY) * 0.5
        : sourceY;
    } else {
      handleX = sourceX + (targetX - sourceX) * 0.5;
      handleY = sourceY + (targetY - sourceY) * stepPosition;
    }
  }

  // ── Free waypoint drag ────────────────────────────────────────
  const wpDrag = useRef<{ index: number; startX: number; startY: number; base: Waypoint[]; moved: boolean } | null>(null);

  const onWpDown = useCallback((index: number, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    wpDrag.current = { index, startX: e.clientX, startY: e.clientY, base: [...waypoints], moved: false };
  }, [waypoints]);

  const onWpMove = useCallback((e: React.PointerEvent) => {
    const drag = wpDrag.current;
    if (!drag) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.moved = true;
    window.dispatchEvent(new CustomEvent('wf-edge-point-drag', {
      detail: { id, index: drag.index, dx, dy, base: drag.base },
    }));
  }, [id]);

  const onWpUp = useCallback((e: React.PointerEvent) => {
    if (!wpDrag.current) return;
    e.stopPropagation();
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    wpDrag.current = null;
  }, []);

  const insertPoint = useCallback((index: number, x: number, y: number, e: React.MouseEvent) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-point-add', {
      detail: { id, index, x, y },
    }));
  }, [id]);

  const removePoint = useCallback((index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('wf-edge-point-remove', { detail: { id, index } }));
  }, [id]);

  // ── Preset-shape geometry drag ────────────────────────────────
  const bendDrag = useRef<{ startX: number; startY: number; bend: BendConfig; moved: boolean } | null>(null);
  const presetBend: BendConfig = shape === 'default'
    ? { curvature: clamp(data?.bend?.curvature ?? DEFAULT_BEND.curvature, 0.05, 1) }
    : {
        offset: clamp(data?.bend?.offset ?? DEFAULT_BEND.offset, 8, 120),
        stepPosition: clamp(data?.bend?.stepPosition ?? DEFAULT_BEND.stepPosition, 0.1, 0.9),
      };

  const onBendDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    bendDrag.current = { startX: e.clientX, startY: e.clientY, bend: { ...presetBend }, moved: false };
  }, [presetBend]);

  const onBendMove = useCallback((e: React.PointerEvent) => {
    const drag = bendDrag.current;
    if (!drag) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.moved = true;
    window.dispatchEvent(new CustomEvent('wf-edge-bend-drag', {
      detail: { id, dx, dy, base: drag.bend, shape },
    }));
  }, [id, shape]);

  const onBendUp = useCallback((e: React.PointerEvent) => {
    if (!bendDrag.current) return;
    e.stopPropagation();
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    bendDrag.current = null;
  }, []);

  const gripClass = `w-3.5 h-3.5 rounded-full cursor-grab active:cursor-grabbing
    bg-indigo-400 border-2 border-white shadow-[0_0_8px_rgba(129,140,248,0.9)]
    hover:bg-indigo-300 hover:scale-125 transition-transform`;

  const at = (x: number, y: number): React.CSSProperties => ({
    transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
    pointerEvents: 'all',
  });

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={style}
        interactionWidth={interactionWidth ?? 20}
      />
      {selected && (
        <EdgeLabelRenderer>
          {free ? (
            <>
              {/* A grip on every bend point */}
              {waypoints.map((wp, i) => (
                <div key={`wp-${i}`} className="nodrag nopan absolute" style={{ ...at(wp.x, wp.y), zIndex: 1002 }}
                  title="拖动移动折点 · 双击删除">
                  <div
                    data-edge-waypoint={i}
                    onPointerDown={e => onWpDown(i, e)}
                    onPointerMove={onWpMove}
                    onPointerUp={onWpUp}
                    onPointerCancel={onWpUp}
                    onDoubleClick={e => removePoint(i, e)}
                    className={gripClass}
                  />
                </div>
              ))}
              {/* A "+" at the middle of every segment (including both ends) */}
              {Array.from({ length: waypoints.length + 1 }).map((_, seg) => {
                const a = seg === 0 ? { x: sourceX, y: sourceY } : waypoints[seg - 1];
                const b = seg === waypoints.length ? { x: targetX, y: targetY } : waypoints[seg];
                const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
                return (
                  <div key={`add-${seg}`} className="nodrag nopan absolute" style={{ ...at(mx, my), zIndex: 1001 }}
                    title="点击新增折点">
                    <button
                      data-edge-add={seg}
                      onClick={e => insertPoint(seg, mx, my, e)}
                      className="w-4 h-4 rounded-full bg-gray-900/90 border border-indigo-400 text-indigo-300
                                 text-[11px] leading-none flex items-center justify-center cursor-copy
                                 hover:bg-indigo-500 hover:text-white transition-colors"
                    >+</button>
                  </div>
                );
              })}
            </>
          ) : shape === 'free' ? (
            /* Brand-new edge: one "+" invites the first bend point */
            <div className="nodrag nopan absolute" style={{ ...at(handleX, handleY), zIndex: 1001 }}
              title="点击新增折点，然后拖动折点">
              <button
                data-edge-add={0}
                onClick={e => insertPoint(0, handleX, handleY, e)}
                className="w-4 h-4 rounded-full bg-gray-900/90 border border-indigo-400 text-indigo-300
                           text-[11px] leading-none flex items-center justify-center cursor-copy
                           hover:bg-indigo-500 hover:text-white transition-colors"
              >+</button>
            </div>
          ) : (
            <div className="nodrag nopan absolute" style={{ ...at(handleX, handleY), zIndex: 1001 }}
              title={shape === 'default' ? '拖动调整曲率' : '拖动调整折点位置与距离'}>
              <div
                data-edge-handle={id}
                onPointerDown={onBendDown}
                onPointerMove={onBendMove}
                onPointerUp={onBendUp}
                onPointerCancel={onBendUp}
                className={gripClass}
              />
            </div>
          )}
        </EdgeLabelRenderer>
      )}
    </>
  );
}
