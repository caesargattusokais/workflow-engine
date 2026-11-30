package com.github.wf.auth;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Group administration rules.
 *
 * <ul>
 *   <li>Any signed-in user: create a group and become its first group admin.</li>
 *   <li>Creator or global ADMIN: delete a group once it is empty (no members/data).</li>
 *   <li>Group admin or global ADMIN: invite members (the target keeps the right
 *       to refuse — joining requires an explicit accept), remove ordinary
 *       members, and appoint/revoke group admins — a group must always keep
 *       at least one admin. Appointing requires the target to be a member.</li>
 *   <li>Member: see the group and its members, leave voluntarily.</li>
 * </ul>
 *
 * <p>Membership lives in {@link UserStore}; group metadata lives in
 * {@link GroupStore}; pending invitations live in {@link InvitationStore}.
 * This service keeps the three consistent.
 */
public class GroupService {

    private static final String GLOBAL_ADMIN_ROLE = "ADMIN";
    private static final String ID_PATTERN = "[A-Za-z0-9_.-]{1,64}";

    private final UserStore users;
    private final GroupStore groups;
    private final GroupUsageChecker usage;
    private final InvitationStore invitations;

    public GroupService(UserStore users, GroupStore groups, GroupUsageChecker usage,
                        InvitationStore invitations) {
        this.users = users;
        this.groups = groups;
        this.usage = usage;
        this.invitations = invitations;
    }

    public record GroupView(GroupInfo group, int memberCount, boolean member, boolean groupAdmin) {}
    public record MemberView(String username, String displayName, boolean groupAdmin) {}
    public record CandidateView(String username, String displayName) {}
    /** A pending invitation as seen by the invited user. */
    public record InviteView(String id, String groupId, String groupName, String inviter, long createdAt) {}

    /** Accounts available for group membership. Deliberately minimal: no roles or hashes. */
    public List<CandidateView> listCandidates(AuthUser actor) {
        requireAuthenticated(actor);
        return users.listAll().stream()
                .map(u -> new CandidateView(u.getUsername(), u.getDisplayName())).toList();
    }

    // ── Visibility ───────────────────────────────────────────────────────

    public List<GroupView> list(AuthUser actor) {
        requireAuthenticated(actor);
        Set<String> mine = new LinkedHashSet<>();
        if (isAdmin(actor)) {
            for (GroupInfo g : groups.listAll()) mine.add(g.id());
        } else {
            AuthUser current = fresh(actor);
            mine.addAll(lower(current.getGroups()));
            mine.addAll(lower(current.getAdminGroups()));
        }
        Map<String, List<AuthUser>> byGroup = membersByGroup();
        List<GroupView> out = new ArrayList<>();
        for (String id : mine) {
            GroupInfo info = groups.find(id).orElseGet(() ->
                    new GroupInfo(id, id, "", "legacy", 0));
            out.add(new GroupView(info, byGroup.getOrDefault(id, List.of()).size(),
                    isMember(actor, id), isGroupAdmin(actor, id)));
        }
        return out;
    }

    public List<MemberView> members(AuthUser actor, String groupId) {
        String id = normalize(groupId);
        requireVisible(actor, id);
        List<MemberView> out = new ArrayList<>();
        for (AuthUser u : users.listAll()) {
            if (lower(u.getGroups()).contains(id) || lower(u.getAdminGroups()).contains(id)) {
                out.add(new MemberView(u.getUsername(), u.getDisplayName(),
                        lower(u.getAdminGroups()).contains(id)));
            }
        }
        return out;
    }

    // ── Group lifecycle (any signed-in user may create) ──────────────────

    public GroupInfo create(AuthUser actor, String id, String name, String description) {
        requireAuthenticated(actor);
        String normalized = normalize(id);
        if (!normalized.matches(ID_PATTERN)) {
            throw GroupException.badRequest("群 ID 只能包含字母、数字、点、下划线、连字符（1-64 位）");
        }
        if (groups.find(normalized).isPresent()) throw GroupException.conflict("群 ID 已存在: " + normalized);
        GroupInfo info = new GroupInfo(normalized,
                name == null || name.isBlank() ? normalized : name.trim(),
                description == null ? "" : description.trim(),
                actor.getUsername(), System.currentTimeMillis());
        groups.create(info);
        // The creator becomes the first group admin. Membership is read from the
        // store, not the request principal, just like leave() does.
        Stored creator = requireUser(actor.getUsername());
        List<String> gs = new ArrayList<>(lower(creator.user().getGroups()));
        List<String> ag = new ArrayList<>(lower(creator.user().getAdminGroups()));
        if (!gs.contains(normalized)) gs.add(normalized);
        if (!ag.contains(normalized)) ag.add(normalized);
        update(actor.getUsername(), gs, ag);
        return info;
    }

    public void delete(AuthUser actor, String groupId) {
        requireAuthenticated(actor);
        String id = normalize(groupId);
        GroupInfo info = groups.find(id).orElseThrow(() -> GroupException.notFound("群不存在: " + id));
        boolean creator = normalizeUser(info.createdBy()).equals(normalizeUser(actor.getUsername()));
        if (!isAdmin(actor) && !creator) {
            throw GroupException.forbidden("只有建群者或全局管理员可以删除该群");
        }
        long memberCount = memberCount(id);
        if (memberCount > 0) {
            throw GroupException.conflict("群内仍有 " + memberCount + " 名成员，请先移除成员");
        }
        if (usage != null && usage.inUse(id)) {
            throw GroupException.conflict("群内仍有实例、定义或草稿，无法删除");
        }
        groups.delete(id);
        invitations.deleteByGroup(id); // no dangling invites to a deleted group
    }

    // ── Membership (invite-based: the target keeps the right to refuse) ───

    /** Create a pending invitation. Joining happens only on the target's accept. */
    public void invite(AuthUser actor, String groupId, String username) {
        String id = normalize(groupId);
        requireGroupAdmin(actor, id);
        if (groups.find(id).isEmpty()) throw GroupException.notFound("群不存在: " + id);
        String target = normalizeUser(username);
        Stored targetUser = requireUser(target);
        if (lower(targetUser.user().getGroups()).contains(id)
                || lower(targetUser.user().getAdminGroups()).contains(id)) {
            throw GroupException.conflict("对方已经是群成员: " + target);
        }
        if (invitations.findPending(id, target).isPresent()) {
            throw GroupException.conflict("已存在待处理的邀请，等待对方处理");
        }
        invitations.create(new GroupInvitation(java.util.UUID.randomUUID().toString(),
                id, normalizeUser(actor.getUsername()), target, System.currentTimeMillis(),
                GroupInvitation.PENDING));
    }

    /** Pending invitations addressed to the current user. */
    public List<InviteView> myInvitations(AuthUser actor) {
        requireAuthenticated(actor);
        List<InviteView> out = new ArrayList<>();
        for (GroupInvitation inv : invitations.listPendingByTarget(actor.getUsername())) {
            String groupName = groups.find(inv.groupId()).map(GroupInfo::name).orElse(inv.groupId());
            out.add(new InviteView(inv.id(), inv.groupId(), groupName, inv.inviter(), inv.createdAt()));
        }
        return out;
    }

    /** The invited user joins the group. Only the target may accept. */
    public void acceptInvitation(AuthUser actor, String inviteId) {
        GroupInvitation inv = requireOwnPendingInvitation(actor, inviteId);
        String id = inv.groupId();
        if (groups.find(id).isEmpty()) {
            invitations.updateStatus(inv.id(), GroupInvitation.CANCELLED);
            throw GroupException.notFound("群不存在或已被删除: " + id);
        }
        Stored target = requireUser(actor.getUsername());
        List<String> gs = new ArrayList<>(lower(target.user().getGroups()));
        if (!gs.contains(id)) gs.add(id);
        update(actor.getUsername(), gs, target.user().getAdminGroups());
        invitations.updateStatus(inv.id(), GroupInvitation.ACCEPTED);
    }

    /** The invited user refuses. Only the target may reject. */
    public void rejectInvitation(AuthUser actor, String inviteId) {
        GroupInvitation inv = requireOwnPendingInvitation(actor, inviteId);
        invitations.updateStatus(inv.id(), GroupInvitation.REJECTED);
    }

    /** The inviter (or a group admin / global ADMIN) withdraws a pending invitation. */
    public void cancelInvitation(AuthUser actor, String inviteId) {
        requireAuthenticated(actor);
        GroupInvitation inv = invitations.find(inviteId)
                .orElseThrow(() -> GroupException.notFound("邀请不存在: " + inviteId));
        if (!GroupInvitation.PENDING.equals(inv.status())) {
            throw GroupException.conflict("邀请已处理，无法撤销");
        }
        boolean groupAdmin = isGroupAdmin(actor, inv.groupId());
        boolean inviter = normalizeUser(actor.getUsername()).equals(inv.inviter());
        if (!inviter && !groupAdmin) {
            throw GroupException.forbidden("只有邀请人或群管理员可以撤销邀请");
        }
        invitations.updateStatus(inv.id(), GroupInvitation.CANCELLED);
    }

    private GroupInvitation requireOwnPendingInvitation(AuthUser actor, String inviteId) {
        requireAuthenticated(actor);
        GroupInvitation inv = invitations.find(inviteId)
                .orElseThrow(() -> GroupException.notFound("邀请不存在: " + inviteId));
        if (!normalizeUser(actor.getUsername()).equals(inv.target())) {
            throw GroupException.forbidden("只能处理发给自己的邀请");
        }
        if (!GroupInvitation.PENDING.equals(inv.status())) {
            throw GroupException.conflict("邀请已被处理");
        }
        return inv;
    }

    public void removeMember(AuthUser actor, String groupId, String username) {
        String id = normalize(groupId);
        requireGroupAdmin(actor, id);
        String target = normalizeUser(username);
        Stored targetUser = requireUser(target);
        // Revoking a group admin is a global-admin operation; a group admin may
        // only remove ordinary members from their own group.
        if (!isAdmin(actor) && lower(targetUser.user().getAdminGroups()).contains(id)) {
            throw GroupException.forbidden("只有全局管理员可以移除群管理员");
        }
        List<String> gs = new ArrayList<>(lower(targetUser.user().getGroups()));
        List<String> ag = new ArrayList<>(lower(targetUser.user().getAdminGroups()));
        gs.remove(id);
        ag.remove(id);
        update(target, gs, ag);
    }

    /** A member may leave at any time — no one can be held in a group. */
    public void leave(AuthUser actor, String groupId) {
        String id = normalize(groupId);
        requireAuthenticated(actor);
        // Membership must be read from the store, not from the request principal:
        // a stale principal would allow a second leave after removal.
        Stored target = requireUser(actor.getUsername());
        boolean inGroup = lower(target.user().getGroups()).contains(id)
                || lower(target.user().getAdminGroups()).contains(id);
        if (!inGroup) throw GroupException.notFound("你不属于该群: " + id);
        List<String> gs = new ArrayList<>(lower(target.user().getGroups()));
        List<String> ag = new ArrayList<>(lower(target.user().getAdminGroups()));
        gs.remove(id);
        ag.remove(id);
        update(actor.getUsername(), gs, ag);
    }

    /** Appoint or revoke a group admin: any admin of this group or the global ADMIN. */
    public void setAdmin(AuthUser actor, String groupId, String username, boolean admin) {
        String id = normalize(groupId);
        requireGroupAdmin(actor, id);
        String target = normalizeUser(username);
        Stored targetUser = requireUser(target);
        List<String> gs = new ArrayList<>(lower(targetUser.user().getGroups()));
        List<String> ag = new ArrayList<>(lower(targetUser.user().getAdminGroups()));
        if (admin) {
            // Appointing must not bypass the invite flow: only existing members
            // can be promoted, so nobody is pulled into a group without consent.
            if (!gs.contains(id)) {
                throw GroupException.conflict("对方不在群内，请先邀请对方加入群");
            }
            if (!ag.contains(id)) ag.add(id);
        } else {
            if (!ag.contains(id)) return; // not an admin of this group — nothing to revoke
            // Keep at least one group admin so the group never becomes unmanageable.
            // The global ADMIN may bypass this: they can manage every group anyway.
            if (!isAdmin(actor) && adminCount(id) <= 1) {
                throw GroupException.conflict("群内至少保留一名管理员，请先任命其他管理员");
            }
            ag.remove(id); // keeps membership; only the admin privilege is revoked
        }
        update(target, gs, ag);
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    private record Stored(AuthUser user) {}

    private Stored requireUser(String username) {
        Optional<UserStore.StoredUser> found = users.findByUsername(username);
        if (found.isEmpty()) throw GroupException.notFound("用户不存在: " + username);
        return new Stored(found.get().user());
    }

    private void update(String username, List<String> gs, List<String> ag) {
        if (!users.updateMembership(username, gs, ag)) {
            throw GroupException.notFound("用户不存在: " + username);
        }
    }

    /** Raw member count — no visibility check: the creator may have already left. */
    private long memberCount(String groupId) {
        return users.listAll().stream()
                .filter(u -> lower(u.getGroups()).contains(groupId)
                        || lower(u.getAdminGroups()).contains(groupId))
                .count();
    }

    private Map<String, List<AuthUser>> membersByGroup() {
        Map<String, List<AuthUser>> byGroup = new LinkedHashMap<>();
        for (AuthUser u : users.listAll()) {
            Set<String> ids = new LinkedHashSet<>(lower(u.getGroups()));
            ids.addAll(lower(u.getAdminGroups()));
            for (String id : ids) {
                byGroup.computeIfAbsent(id, k -> new ArrayList<>()).add(u);
            }
        }
        return byGroup;
    }

    private boolean isAdmin(AuthUser actor) {
        return actor.getRoles().stream().anyMatch(r -> GLOBAL_ADMIN_ROLE.equalsIgnoreCase(r));
    }

    private AuthUser fresh(AuthUser actor) {
        if (actor == null) return null;
        return users.findByUsername(actor.getUsername())
                .map(UserStore.StoredUser::user).orElse(actor);
    }

    private boolean isGroupAdmin(AuthUser actor, String groupId) {
        if (isAdmin(actor)) return true;
        // Read membership from the store: the request principal can be a stale
        // snapshot right after a create/add/remove in the same session.
        return lower(fresh(actor).getAdminGroups()).contains(groupId);
    }

    private boolean isMember(AuthUser actor, String groupId) {
        return isGroupAdmin(actor, groupId) || lower(fresh(actor).getGroups()).contains(groupId);
    }

    private void requireAuthenticated(AuthUser actor) {
        if (actor == null) throw GroupException.forbidden("请先登录");
    }

    /** Number of users holding the group-admin privilege for {@code groupId}. */
    private long adminCount(String groupId) {
        return users.listAll().stream()
                .filter(u -> lower(u.getAdminGroups()).contains(groupId))
                .count();
    }

    private void requireGroupAdmin(AuthUser actor, String groupId) {
        requireAuthenticated(actor);
        if (!isGroupAdmin(actor, groupId)) throw GroupException.forbidden("只有群管理员可以管理成员");
    }

    private void requireVisible(AuthUser actor, String groupId) {
        requireAuthenticated(actor);
        if (!isMember(actor, groupId)) throw GroupException.notFound("群不存在或无权访问: " + groupId);
    }

    private static String normalize(String id) {
        return id == null ? "" : id.trim().toLowerCase(Locale.ROOT);
    }

    private static String normalizeUser(String username) {
        return username == null ? "" : username.trim().toLowerCase(Locale.ROOT);
    }

    private static List<String> lower(List<String> values) {
        if (values == null) return List.of();
        List<String> out = new ArrayList<>();
        for (String v : values) if (v != null && !v.isBlank()) out.add(v.toLowerCase(Locale.ROOT));
        return out;
    }
}
