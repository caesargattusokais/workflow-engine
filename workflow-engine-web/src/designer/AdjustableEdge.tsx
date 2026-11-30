import { useCallback, useRef } from 'react';
import {
  BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath,
  getStraightPath, Position,
  type EdgeProps, type Node,
} from '@xyflow/react';
import { getEdgeShape, type EdgeShape } from './edgeStyles';

/**
 * Custom edge with a draggable control handle. Selected edges show a small
 * grip at the curve/step midpoint; dragging it adjusts the visual geometry:
 *   - default (bezier): curvature 0.05..1   → how strongly the line bows
 *   - smoothstep/step:  offset 8..120 + stepPosition 0.1..0.9 → bend distance
 *   - straight: no geometry to adjust (switch shape instead)
 *
 * Geometry lives in `data.bend` so it survives draft save/load (drafts persist
 * the full graph JSON). It is purely visual — YAML export ignores it.
 */
export interface BendConfig {
  curvature?: number;   // bezier
  offset?: number;      // smoothstep / step — distance from endpoint to bend
  stepPosition?: number; // 0..1 where the bend occurs
}

export interface AdjustableEdgeData extends Record<string, unknown> {
  edgeType?: string;
  edgeShape?: EdgeShape;
  bend?: BendConfig;
}

export const DEFAULT_BEND: Required<BendConfig> = {
  curvature: 0.25,
  offset: 20,
  stepPosition: 0.5,
};

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

type Props = EdgeProps & { data?: AdjustableEdgeData };

export default function AdjustableEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition = Position.Right, targetPosition = Position.Left,
  markerEnd, style, data, selected, interactionWidth,
}: Props) {
  // FlowCanvas always writes data.edgeShape; fall back to its default shape.
  const shape = getEdgeShape({ data });
  const bend: Required<BendConfig> = {
    curvature: clamp(data?.bend?.curvature ?? DEFAULT_BEND.curvature, 0.05, 1),
    offset: clamp(data?.bend?.offset ?? DEFAULT_BEND.offset, 8, 120),
    stepPosition: clamp(data?.bend?.stepPosition ?? DEFAULT_BEND.stepPosition, 0.1, 0.9),
  };

  let path: string, labelX: number, labelY: number;
  let handleX: number, handleY: number;

  if (shape === 'straight') {
    [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
    handleX = labelX; handleY = labelY;
  } else if (shape === 'default') {
    [path, labelX, labelY] = getBezierPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      curvature: bend.curvature,
    });
    // Bezier control points sit away from the straight line between endpoints;
    // place the grip at the apex of that bow so dragging it feels natural.
    const horizontal = sourcePosition === Position.Right || sourcePosition === Position.Left;
    if (horizontal) {
      handleX = (sourceX + targetX) / 2;
      handleY = (sourceY + targetY) / 2 + (sourceY - targetY) * bend.curvature * 0.5;
    } else {
      handleX = (sourceX + targetX) / 2 + (sourceX - targetX) * bend.curvature * 0.5;
      handleY = (sourceY + targetY) / 2;
    }
  } else {
    // smoothstep / step
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: shape === 'smoothstep' ? Math.min(bend.offset / 2, 20) : 0,
      offset: bend.offset,
      stepPosition: bend.stepPosition,
    });
    // The bend point for a horizontal flow sits at x interpolated between
    // source and target by stepPosition; y follows the larger offset side.
    const horizontal = sourcePosition === Position.Right || sourcePosition === Position.Left;
    if (horizontal) {
      handleX = sourceX + (targetX - sourceX) * bend.stepPosition;
      handleY = Math.abs(targetY - sourceY) > bend.offset * 2
        ? sourceY + (targetY - sourceY) * 0.5
        : sourceY;
    } else {
      handleX = sourceX + (targetX - sourceX) * 0.5;
      handleY = sourceY + (targetY - sourceY) * bend.stepPosition;
    }
  }

  // Drag → geometry. The grip lives inside EdgeLabelRenderer, which renders in
  // screen space (transformed by the viewport), so pointer deltas must be
  // divided by the current zoom. ReactFlow exposes the zoom via the store.
  const dragRef = useRef<{ startX: number; startY: number; bend: Required<BendConfig>; moved: boolean } | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    // Only left button; stop propagation so the pane doesn't start panning.
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, bend: { ...bend }, moved: false };
  }, [bend]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.moved = true;
    window.dispatchEvent(new CustomEvent('wf-edge-bend-drag', {
      detail: { id, dx, dy, base: drag.bend, shape },
    }));
  }, [id, shape]);

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    dragRef.current = null;
  }, []);

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={style}
        interactionWidth={interactionWidth ?? 20}
      />
      {selected && shape !== 'straight' && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan absolute"
            style={{
              transform: `translate(-50%, -50%) translate(${handleX}px, ${handleY}px)`,
              pointerEvents: 'all',
              zIndex: 1001,
            }}
            title={shape === 'default' ? '拖动调整曲率' : '拖动调整折点位置与距离'}
            data-edge-handle={id}
          >
            <div
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              className="w-3.5 h-3.5 rounded-full cursor-grab active:cursor-grabbing
                         bg-indigo-400 border-2 border-white shadow-[0_0_8px_rgba(129,140,248,0.9)]
                         hover:bg-indigo-300 hover:scale-125 transition-transform"
            />
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
