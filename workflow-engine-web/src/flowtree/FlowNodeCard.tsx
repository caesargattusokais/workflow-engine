import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Play, Square, UserRound, Cog, GitBranch, GitFork, GitMerge,
  Timer, Boxes, Sparkles, type LucideIcon,
} from 'lucide-react';
import { useT } from '../i18n';

/**
 * Read-only, light-theme card used by the Flow Tree page — a presentation
 * view inspired by the "Project Workflow Tree" design (white rounded cards,
 * a small tinted icon badge, an assignee row and a type tag).
 *
 * This is deliberately separate from designer/nodes/* which are dark-theme
 * and interactive. Here nothing can be edited; the card only communicates
 * what the node is and who owns it.
 */

type Meta = { icon: LucideIcon; tint: string; compact: boolean; labelKey: keyof ReturnType<typeof useT>['t']['nodes'] };

const META: Record<string, Meta> = {
  startEvent:        { icon: Play,       tint: '#22c55e', compact: true,  labelKey: 'startEvent' },
  endEvent:          { icon: Square,     tint: '#ef4444', compact: true,  labelKey: 'endEvent' },
  userTask:          { icon: UserRound,  tint: '#3b82f6', compact: false, labelKey: 'userTask' },
  serviceTask:       { icon: Cog,        tint: '#0ea5e9', compact: false, labelKey: 'serviceTask' },
  exclusiveGateway:  { icon: GitBranch,  tint: '#f59e0b', compact: true,  labelKey: 'exclusiveGateway' },
  parallelGateway:   { icon: GitFork,    tint: '#8b5cf6', compact: true,  labelKey: 'parallelGateway' },
  inclusiveGateway:  { icon: GitMerge,   tint: '#c084fc', compact: true,  labelKey: 'inclusiveGateway' },
  timer:             { icon: Timer,      tint: '#f97316', compact: true,  labelKey: 'timer' },
  callActivity:      { icon: Boxes,      tint: '#6366f1', compact: false, labelKey: 'callActivity' },
  aiTask:            { icon: Sparkles,   tint: '#ec4899', compact: false, labelKey: 'aiTask' },
};

// Deterministic pastel palette for assignee initials — no external avatars.
const AVATAR_COLORS = ['#fde2b7', '#d7e6fd', '#e7ddfa', '#d8f0e2', '#fbd9de', '#d9eef3'];
function avatarColor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function initials(name: string) {
  const s = name.trim();
  return s ? s.slice(0, 1).toUpperCase() : '?';
}

function Assignee({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1" title={name}>
      <span className="w-[18px] h-[18px] rounded-full flex items-center justify-center text-[9px] font-semibold text-slate-600 ring-1 ring-white"
        style={{ background: avatarColor(name) }}>
        {initials(name)}
      </span>
    </span>
  );
}

/** Split "a,b" / "a, b" / JSON-array-ish strings into distinct assignees. */
function assignees(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  } catch { /* not JSON — treat as plain text */ }
  return value.split(/[,，;；\s]+/).filter(Boolean);
}

export default function FlowNodeCard({ data, type }: NodeProps) {
  const { t } = useT();
  const meta = META[(type as string) || ''] || { icon: UserRound, tint: '#64748b', compact: false, labelKey: 'userTask' as const };
  const Icon = meta.icon;
  const name = (data.name as string) || (t.nodes[meta.labelKey] as string) || (type as string);
  const people = assignees(data.assignee ?? data.assignees ?? data.candidateGroups);
  const status = data.status as string | undefined;
  const active = !!data.active;

  const cardShadow = active
    ? '0 10px 30px rgba(59,130,246,0.22)'
    : '0 6px 18px rgba(15,23,42,0.07), 0 1px 3px rgba(15,23,42,0.05)';

  return (
    <div className="relative">
      <Handle type="target" position={Position.Top}
        className="!w-1.5 !h-1.5 !border-0 !bg-slate-300" />
      <div
        className="rounded-xl bg-white border border-slate-200/90 transition-shadow"
        style={{ boxShadow: cardShadow, minWidth: meta.compact ? 132 : 190, maxWidth: 230 }}
      >
        {/* faint tinted top strip — just enough to hint the node type */}
        <div className="h-[2px] rounded-t-xl" style={{ background: `linear-gradient(90deg, ${meta.tint}bb, ${meta.tint}18)` }} />

        {meta.compact ? (
          <div className="px-2.5 py-1.5 flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
              style={{ background: `${meta.tint}1f`, color: meta.tint }}>
              <Icon size={12} strokeWidth={2.2} />
            </span>
            <span className="text-[11px] font-medium text-slate-700 truncate max-w-[104px]">{name}</span>
          </div>
        ) : (
          <div className="px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{ background: `${meta.tint}1f`, color: meta.tint }}>
                <Icon size={14} strokeWidth={2.2} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-semibold text-slate-800 truncate" title={name}>{name}</div>
                <div className="text-[9.5px] text-slate-400 mt-0.5 font-mono truncate">
                  {t.nodes[meta.labelKey] as string}
                </div>
              </div>
            </div>

            {/* assignee row — mirrors the reference's "Assigned to" avatars */}
            {people.length > 0 && (
              <div className="mt-2 flex items-center gap-1.5">
                <span className="text-[9px] text-slate-400">{t.flowtree.assignedTo}</span>
                <span className="flex -space-x-1">
                  {people.slice(0, 4).map((p, i) => <Assignee key={`${p}-${i}`} name={p} />)}
                </span>
                {people.length > 4 && <span className="text-[9px] text-slate-400">+{people.length - 4}</span>}
              </div>
            )}

            {/* type tag — the reference's little coloured "Tech-Stack" pill */}
            <div className="mt-2 flex items-center gap-1.5 flex-wrap">
              <span className="text-[9px] font-medium px-1.5 py-0.5 rounded"
                style={{ background: `${meta.tint}14`, color: meta.tint }}>
                {t.nodes[meta.labelKey] as string}
              </span>
              {status && (
                <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                  {status}
                </span>
              )}
              {active && <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" title="active" />}
            </div>
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Bottom}
        className="!w-1.5 !h-1.5 !border-0 !bg-slate-300" />
    </div>
  );
}
