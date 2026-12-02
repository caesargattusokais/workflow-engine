import { Handle, Position } from '@xyflow/react';

/**
 * Shared node shell.
 *
 * The node is intentionally a step above the canvas (light on dark canvas,
 * white on light canvas) so it reads as a card floating above the surface.
 * Surface colours come from --node-* theme variables; only the type tint
 * stays fixed. A tinted sheen + top accent bar keeps each type recognisable.
 */
export default function NodeShell({ data, icon, tint, kind, sub }: {
  data: any;
  icon: React.ReactNode;
  tint: string; // e.g. '#60a5fa'
  kind?: string;
  sub?: React.ReactNode;
  shape?: 'card' | 'round';
}) {
  return (
    <div className="relative">
      <Handle
        type="target"
        position={Position.Top}
        className="!w-2.5 !h-2.5 !border-0"
        style={{ background: 'var(--wf-handle)', boxShadow: '0 0 0 3px var(--wf-handle-ring)' }}
      />
      <div
        className="node-card min-w-[176px] rounded-xl overflow-hidden"
        style={{
          background: `linear-gradient(135deg, ${tint}1c 0%, var(--node-sheen) 45%, transparent 100%), var(--node-bg)`,
          border: `1px solid ${tint}66`,
          borderColor: 'var(--node-border)',
          boxShadow: 'var(--node-shadow, inset 0 1px 0 rgba(255,255,255,0.09), 0 10px 26px rgba(0,0,0,0.45))',
        }}
      >
        {/* top accent — same 3px type-coloured strip as the flow tree */}
        <div style={{ height: 3, background: `linear-gradient(90deg, ${tint} 0%, ${tint}22 100%)` }} />
        <div className="px-3 py-2.5 flex items-center gap-2.5">
          <span
            className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 [&>svg]:!w-[18px] [&>svg]:!h-[18px]"
            style={{ backgroundColor: `${tint}22`, color: tint, boxShadow: `inset 0 1px 0 ${tint}33` }}
          >
            {icon}
          </span>
          <div className="min-w-0">
            {/* Theme ink, NOT hard-coded white: light-theme cards are white. */}
            <div className="text-[13px] font-semibold truncate max-w-[128px]" style={{ color: 'var(--node-ink)' }}>
              {data.name as string || kind}
            </div>
            <div className="text-[10px] mt-0.5 font-mono truncate max-w-[128px]" style={{ color: 'var(--ink-3)' }}>
              {sub || kind}
            </div>
          </div>
        </div>
        {/* Blueprint-style uppercase category tag, matching the flow tree */}
        <div className="px-3 pb-2">
          <span className="text-[9px] font-bold tracking-[.1em] px-1.5 py-0.5 rounded"
            style={{ background: `${tint}1f`, color: 'var(--node-ink)' }}>
            {(kind || 'NODE').toUpperCase()}
          </span>
        </div>
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        className="!w-2.5 !h-2.5 !border-0"
        style={{ background: 'var(--wf-handle)', boxShadow: '0 0 0 3px var(--wf-handle-ring)' }}
      />
    </div>
  );
}
