import { useCallback, useEffect, useState } from 'react';
import { Users, Plus, Trash2, Shield, UserMinus, LogOut, RefreshCw, ChevronDown, MailCheck } from 'lucide-react';
import { useT } from '../i18n';
import { showToast } from '../api/toast';
import {
  listGroups, listGroupMembers, listGroupCandidates, createGroup, deleteGroup,
  inviteGroupMember, removeGroupMember, leaveGroup, setGroupAdmin,
  listMyInvitations, acceptInvitation, rejectInvitation, setCurrentGroup,
  type GroupView, type GroupMember, type GroupInvitation, type LoginUser,
} from '../api/client';

interface Props {
  currentUser: LoginUser;
  /** Reload /auth/me so the header group selector reflects membership changes. */
  onMembershipChanged: () => void;
}

export default function GroupManagePage({ currentUser, onMembershipChanged }: Props) {
  const { t } = useT();
  const isGlobalAdmin = (currentUser.roles || []).some(r => r.toLowerCase() === 'admin');
  const [groups, setGroups] = useState<GroupView[]>([]);
  const [candidates, setCandidates] = useState<{ username: string; displayName: string }[]>([]);
  const [invites, setInvites] = useState<GroupInvitation[]>([]);
  const [members, setMembers] = useState<Record<string, GroupMember[]>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [selectedUser, setSelectedUser] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [gs, cs, invs] = await Promise.all([listGroups(), listGroupCandidates(), listMyInvitations()]);
      setGroups(gs || []);
      setCandidates(cs || []);
      setInvites(invs || []);
    } catch (e) {
      showToast(`${t.groups.loadFailed}: ${e}`, 'error');
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  const loadMembers = async (id: string) => {
    try {
      const list = await listGroupMembers(id);
      setMembers(prev => ({ ...prev, [id]: list || [] }));
    } catch (e) {
      showToast(`${t.groups.loadFailed}: ${e}`, 'error');
    }
  };

  /** Runs an action; resolves to true on success so callers can react (e.g. switch group). */
  const run = async (action: () => Promise<unknown>, success: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      await action();
      showToast(success, 'success');
      await load();
      if (expanded) await loadMembers(expanded);
      onMembershipChanged();
      return true;
    } catch (e) {
      showToast(`${t.groups.actionFailed}: ${e}`, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const doCreate = async () => {
    if (!newId.trim() || busy) return;
    const ok = await run(() => createGroup(newId.trim(), newName.trim(), newDesc.trim()), t.groups.created);
    // Creating a group switches the sharing scope to it, so subsequent
    // drafts/definitions are stamped with the new group instead of staying private.
    if (ok) setCurrentGroup(newId.trim());
    setNewId(''); setNewName(''); setNewDesc('');
  };

  const toggle = (id: string) => {
    const next = expanded === id ? null : id;
    setExpanded(next);
    if (next && !members[id]) loadMembers(id);
  };

  const isMemberOf = (g: GroupView) => g.member || g.groupAdmin;
  const canManage = (g: GroupView) => g.groupAdmin || isGlobalAdmin;

  return (
    <div className="h-full overflow-auto bg-gray-900 p-6 text-gray-100">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-lg font-semibold text-gray-50 flex items-center gap-2">
              <Users size={18} className="text-blue-600" />{t.groups.title}
            </h1>
            <p className="text-xs text-gray-400 mt-1">{t.groups.subtitle}</p>
          </div>
          <button onClick={load} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs
            bg-gray-800 hover:bg-gray-700 border border-gray-700">
            <RefreshCw size={13} />{t.groups.refresh}
          </button>
        </div>

        {/* Pending invitations addressed to me — joining always needs my consent */}
        {invites.length > 0 && (
          <div className="mb-5 rounded-lg border border-accent/30 bg-accent/10 p-4">
            <h2 className="text-sm font-medium text-gray-50 mb-3 flex items-center gap-2">
              <MailCheck size={14} className="text-blue-600" />{t.groups.pendingInvites}
            </h2>
            <div className="space-y-2">
              {invites.map(inv => (
                <div key={inv.id} className="flex items-center gap-2 px-3 py-2 rounded bg-gray-800/70 text-xs">
                  <span className="flex-1 text-gray-100">
                    {t.groups.invitedYou.replace('{inviter}', inv.inviter).replace('{group}', inv.groupName || inv.groupId)}
                  </span>
                  <button disabled={busy}
                    onClick={() => run(() => acceptInvitation(inv.id), t.groups.inviteAccepted)
                      .then(ok => { if (ok) setCurrentGroup(inv.groupId); })}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium">
                    {t.groups.accept}
                  </button>
                  <button disabled={busy} onClick={() => run(() => rejectInvitation(inv.id), t.groups.inviteRejected)}
                    className="px-2.5 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs">
                    {t.groups.reject}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Any signed-in user can create a group and becomes its first admin */}
        <div className="mb-5 rounded-lg border border-gray-700 bg-gray-850/60 p-4">
            <h2 className="text-sm font-medium text-gray-50 mb-3 flex items-center gap-2">
              <Plus size={14} className="text-emerald-600" />{t.groups.create}
            </h2>
            <div className="flex flex-wrap gap-2 items-end">
              <label className="flex flex-col gap-1 text-[11px] text-gray-400">
                {t.groups.id}
                <input value={newId} onChange={e => setNewId(e.target.value)}
                  placeholder="group-gamma" className="w-40 px-2 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs text-gray-50 outline-none focus:border-blue-500" />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-gray-400">
                {t.groups.name}
                <input value={newName} onChange={e => setNewName(e.target.value)}
                  className="w-44 px-2 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs text-gray-50 outline-none focus:border-blue-500" />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-gray-400 flex-1 min-w-[180px]">
                {t.groups.description}
                <input value={newDesc} onChange={e => setNewDesc(e.target.value)}
                  className="w-full px-2 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs text-gray-50 outline-none focus:border-blue-500" />
              </label>
              <button disabled={busy || !newId.trim()} onClick={doCreate}
                className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium">
                {t.groups.createBtn}
              </button>
            </div>
            <p className="text-[10px] text-gray-500 mt-2">{t.groups.idHint}</p>
        </div>

        {groups.length === 0 && (
          <div className="rounded-lg border border-dashed border-gray-700 p-10 text-center text-sm text-gray-400">
            {t.groups.empty}<br /><span className="text-xs text-gray-500">{t.groups.emptyHint}</span>
          </div>
        )}

        <div className="space-y-3">
          {groups.map(g => {
            const opened = expanded === g.group.id;
            const list = members[g.group.id] || [];
            const chosen = selectedUser[g.group.id] || '';
            // Inviting someone already in the group always fails with 409 —
            // hide them from the picker (same rationale as the share dialog
            // hiding the current group).
            const alreadyIn = new Set(list.map(m => m.username));
            return (
              <div key={g.group.id} className="rounded-lg border border-gray-700 bg-gray-850/50 overflow-hidden">
                <button onClick={() => toggle(g.group.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-800/60">
                  <ChevronDown size={14} className={`text-gray-500 transition-transform ${opened ? 'rotate-180' : ''}`} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-gray-50 truncate">{g.group.name}</div>
                    <div className="text-[11px] text-gray-500 truncate">{g.group.id}{g.group.description ? ` · ${g.group.description}` : ''}</div>
                  </div>
                  <span className="text-[11px] text-gray-400">{g.memberCount} {t.groups.people}</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] ${g.groupAdmin ? 'bg-amber-500/20 text-amber-600' : isMemberOf(g) ? 'bg-blue-500/20 text-blue-600' : 'bg-gray-700 text-gray-300'}`}>
                    {g.groupAdmin ? t.groups.roleAdmin : isMemberOf(g) ? t.groups.roleMember : t.groups.roleOutsider}
                  </span>
                </button>

                {opened && (
                  <div className="border-t border-gray-700 px-4 py-3">
                    {canManage(g) && (
                      <div className="flex gap-2 mb-3">
                        <select value={chosen} onChange={e => setSelectedUser(prev => ({ ...prev, [g.group.id]: e.target.value }))}
                          className="flex-1 px-2 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs outline-none focus:border-blue-500">
                          <option value="">{t.groups.selectUser}</option>
                          {candidates.filter(c => !alreadyIn.has(c.username))
                            .map(c => <option key={c.username} value={c.username}>{c.displayName} ({c.username})</option>)}
                        </select>
                        <button disabled={busy || !chosen} onClick={() => run(() => inviteGroupMember(g.group.id, chosen), t.groups.inviteSent)}
                          className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs">
                          {t.groups.invite}
                        </button>
                      </div>
                    )}

                    <div className="space-y-1">
                      {list.length === 0 && <div className="text-xs text-gray-500">{t.groups.noMembers}</div>}
                      {list.map(m => (
                        <div key={m.username} className="flex items-center gap-2 px-2 py-1.5 rounded bg-gray-800/60 text-xs">
                          <span className="flex-1 text-gray-100">{m.displayName} <span className="text-gray-500">({m.username})</span></span>
                          {m.groupAdmin && <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 text-[10px]">{t.groups.roleAdmin}</span>}
                          {canManage(g) && (
                            <button disabled={busy} title={m.groupAdmin ? t.groups.revokeAdmin : t.groups.makeAdmin}
                              onClick={() => run(() => setGroupAdmin(g.group.id, m.username, !m.groupAdmin), t.groups.adminUpdated)}
                              className="p-1 rounded hover:bg-gray-700 text-gray-400 hover:text-amber-300">
                              <Shield size={13} />
                            </button>
                          )}
                          {canManage(g) && !(m.groupAdmin && !isGlobalAdmin) && (
                            <button disabled={busy} title={t.groups.remove}
                              onClick={() => run(() => removeGroupMember(g.group.id, m.username), t.groups.memberRemoved)}
                              className="p-1 rounded hover:bg-gray-700 text-gray-400 hover:text-red-400">
                              <UserMinus size={13} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex gap-2 mt-3 pt-3 border-t border-gray-700/70">
                      {isMemberOf(g) && (
                        <button disabled={busy} onClick={() => run(() => leaveGroup(g.group.id), t.groups.left)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] bg-gray-700 hover:bg-gray-600">
                          <LogOut size={12} />{t.groups.leave}
                        </button>
                      )}
                      {(isGlobalAdmin || g.group.createdBy?.toLowerCase() === currentUser.username?.toLowerCase()) && (
                        <button disabled={busy} onClick={() => {
                          if (!window.confirm(t.groups.deleteConfirm)) return;
                          run(() => deleteGroup(g.group.id), t.groups.deleted);
                        }} className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] bg-red-900/50 hover:bg-red-800/60 text-red-300">
                          <Trash2 size={12} />{t.groups.delete}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
