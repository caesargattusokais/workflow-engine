import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ReactFlow, Background, BackgroundVariant, MarkerType, Controls,
  type Node, type Edge, type NodeTypes, type EdgeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useT } from '../i18n';
import { listDrafts, getDraft, currentGroup } from '../api/client';
import EmptyStateArt from '../components/EmptyStateArt';
import FlowNodeCard from './FlowNodeCard';
import FlowTreeEdge from './FlowTreeEdge';

/** All workflow node types render as the same light read-only card. */
const nodeTypes: NodeTypes = {
  startEvent: FlowNodeCard, endEvent: FlowNodeCard,
  userTask: FlowNodeCard, serviceTask: FlowNodeCard,
  exclusiveGateway: FlowNodeCard, parallelGateway: FlowNodeCard, inclusiveGateway: FlowNodeCard,
  timer: FlowNodeCard, callActivity: FlowNodeCard, aiTask: FlowNodeCard,
};
const edgeTypes: EdgeTypes = { flowtree: FlowTreeEdge };

interface DraftRow { id: string; name: string; version: number; nodes: Node[]; edges: Edge[] }

/**
 * A presentation-only "flow tree": pick a draft on the left, see its graph as
 * a clean light card tree on the right. Nothing here is editable or saved.
 * Visual language follows the Project Workflow Tree reference — dotted canvas,
 * white rounded cards, hairline blue connectors and a subtle flow animation.
 */
export default function FlowTreePage() {
  const { t, lang } = useT();
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rfRef = useRef<any>(null);
  const seqRef = useRef(0); // discard stale draft loads (same guard as designer)

  useEffect(() => {
    let alive = true;
    setLoading(true);
    listDrafts(1, 50).then((r: any) => {
      if (!alive) return;
      const list: DraftRow[] = r.items || r || [];
      setDrafts(list);
      if (list.length) setActiveId(prev => prev && list.some(d => d.id === prev) ? prev : list[0].id);
    }).catch((e: any) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [currentGroup()]); // re-fetch when the sharing space changes

  const loadGraph = useCallback((id: string) => {
    const seq = ++seqRef.current;
    setError(null);
    getDraft(id).then((d: any) => {
      if (seq !== seqRef.current) return;
      const ns: Node[] = (d.nodes || []).map((n: any) => ({
        id: n.id,
        type: (nodeTypes[n.type as string] ? n.type : 'userTask') as string,
        position: { x: n.position?.x ?? 200, y: n.position?.y ?? 80 },
        data: { ...(n.data || {}) },
        draggable: false, selectable: false, connectable: false,
      }));
      const es: Edge[] = (d.edges || []).map((e: any, i: number) => ({
        id: e.id || `e${i}`,
        source: e.source, target: e.target,
        sourceHandle: e.sourceHandle, targetHandle: e.targetHandle,
        type: 'flowtree',
        label: (e.data?.expr || e.label || '') as string,
        data: { edgeType: e.data?.edgeType, edgeShape: e.data?.edgeShape },
        markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--ft-line-solid)', width: 14, height: 14 },
        selectable: false,
      }));
      setNodes(ns);
      setEdges(es);
      // Fit once the ReactFlow instance has measured the new nodes.
      requestAnimationFrame(() => setTimeout(() => {
        if (seq === seqRef.current && rfRef.current && ns.length) {
          try { rfRef.current.fitView({ duration: 350, padding: 0.25 }); } catch { /* */ }
        }
      }, 80));
    }).catch((e: any) => { if (seq === seqRef.current) setError(e.message); });
  }, []);

  useEffect(() => { if (activeId) loadGraph(activeId); }, [activeId, loadGraph]);

  const activeName = drafts.find(d => d.id === activeId)?.name;

  return (
    <div className="flex h-full w-full" style={{ background: 'var(--ft-page-bg)' }}>
      {/* Draft picker */}
      <aside className="w-56 shrink-0 flex flex-col" style={{ background: 'var(--ft-panel)', borderRight: '1px solid var(--ft-border)' }}>
        <div className="px-3.5 py-3" style={{ borderBottom: '1px solid var(--ft-border-soft)' }}>
          <h2 className="text-[12px] font-semibold" style={{ color: 'var(--ft-ink-strong)' }}>{t.flowtree.title}</h2>
          <p className="text-[10px] mt-0.5 leading-relaxed" style={{ color: 'var(--ft-ink-muted)' }}>{t.flowtree.subtitle}</p>
        </div>
        <div className="flex-1 overflow-y-auto py-1">
          {drafts.map(d => {
            const on = d.id === activeId;
            return (
            <button key={d.id} onClick={() => setActiveId(d.id)}
              className={`w-full text-left px-3.5 py-2 flex items-center gap-2 border-l-2 transition-colors ${on ? '' : 'ft-draft-hover'}`}
              style={on
                ? { background: 'var(--ft-active)', borderColor: 'var(--ft-dot-on)' }
                : { borderColor: 'transparent' }}>
              <span className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ background: on ? 'var(--ft-dot-on)' : 'var(--ft-dot-off)' }} />
              <span className={`text-[11.5px] truncate flex-1 ${on ? 'font-medium' : ''}`}
                style={{ color: on ? 'var(--ft-active-ink)' : 'var(--ft-ink)' }}
                title={d.name}>{d.name}</span>
              <span className="text-[9px] shrink-0" style={{ color: 'var(--ft-ink-muted)' }}>{d.nodes.length}</span>
            </button>
            );
          })}
          {!loading && drafts.length === 0 && (
            <div className="px-4 py-8 text-center text-[11px] leading-relaxed" style={{ color: 'var(--ft-ink-muted)' }}>
              <EmptyStateArt art="flow" title={t.flowtree.noDraft} hint={t.flowtree.noDraftHint} />
            </div>
          )}
          {loading && <div className="px-4 py-6 text-center text-[11px]" style={{ color: 'var(--ft-ink-muted)' }}>{t.dashboard.loading}</div>}
        </div>
        <div className="px-3.5 py-2.5 text-[9.5px]" style={{ borderTop: '1px solid var(--ft-border-soft)', color: 'var(--ft-ink-muted)' }}>
          {t.flowtree.readOnlyHint}
        </div>
      </aside>

      {/* Canvas */}
      <section className="flex-1 min-w-0 flex flex-col">
        <div className="h-12 shrink-0 flex items-center gap-3 px-5"
          style={{ background: 'var(--ft-topbar)', borderBottom: '1px solid var(--ft-border)' }}>
          <span className="text-[13px] font-semibold truncate max-w-[320px]" style={{ color: 'var(--ft-ink-strong)' }} title={activeName}>
            {activeName || t.flowtree.title}
          </span>
          <span className="text-[10px]" style={{ color: 'var(--ft-ink-muted)' }}>
            {nodes.length} {lang === 'zh' ? '节点' : 'nodes'} · {edges.length} {lang === 'zh' ? '连线' : 'edges'}
          </span>
        </div>
        {error ? (
          <div className="flex-1 flex items-center justify-center text-red-500 text-sm">{error}</div>
        ) : nodes.length === 0 && !loading ? (
          <div className="flex-1 flex items-center justify-center">
            <EmptyStateArt art="flow" title={t.flowtree.empty} hint={t.flowtree.emptyHint} />
          </div>
        ) : (
          <div className="flex-1 relative">
            <ReactFlow
              className="ft-canvas"
              nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
              onInit={(rf: any) => { rfRef.current = rf; }}
              nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
              panOnDrag zoomOnScroll zoomOnDoubleClick={false} fitView fitViewOptions={{ padding: 0.25 }}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} color="var(--ft-dot)" gap={20} size={1.2} />
              <Controls showInteractive={false} position="bottom-right"
                className="ft-controls !shadow-sm !rounded-lg" />
            </ReactFlow>
          </div>
        )}
      </section>
    </div>
  );
}
