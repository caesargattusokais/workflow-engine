package com.github.wf.auth;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

/** In-memory invitation store, used by the memory profile and unit tests. */
public class InMemoryInvitationStore implements InvitationStore {

    private final Map<String, GroupInvitation> invitations = new LinkedHashMap<>();

    private static String norm(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    @Override
    public void create(GroupInvitation invitation) {
        if (invitations.containsKey(invitation.id())) {
            throw GroupException.conflict("邀请已存在: " + invitation.id());
        }
        invitations.put(invitation.id(), new GroupInvitation(invitation.id(),
                norm(invitation.groupId()), norm(invitation.inviter()),
                norm(invitation.target()), invitation.createdAt(), invitation.status()));
    }

    @Override
    public Optional<GroupInvitation> find(String id) {
        return Optional.ofNullable(invitations.get(id));
    }

    @Override
    public List<GroupInvitation> listPendingByTarget(String username) {
        String key = norm(username);
        List<GroupInvitation> out = new ArrayList<>();
        for (GroupInvitation inv : invitations.values()) {
            if (GroupInvitation.PENDING.equals(inv.status()) && inv.target().equals(key)) out.add(inv);
        }
        return out;
    }

    @Override
    public List<GroupInvitation> listByGroup(String groupId) {
        String key = norm(groupId);
        List<GroupInvitation> out = new ArrayList<>();
        for (GroupInvitation inv : invitations.values()) {
            if (inv.groupId().equals(key)) out.add(inv);
        }
        return out;
    }

    @Override
    public Optional<GroupInvitation> findPending(String groupId, String target) {
        String group = norm(groupId);
        String user = norm(target);
        for (GroupInvitation inv : invitations.values()) {
            if (GroupInvitation.PENDING.equals(inv.status()) && inv.groupId().equals(group)
                    && inv.target().equals(user)) return Optional.of(inv);
        }
        return Optional.empty();
    }

    @Override
    public void updateStatus(String id, String status) {
        GroupInvitation inv = invitations.get(id);
        if (inv == null) throw GroupException.notFound("邀请不存在: " + id);
        invitations.put(id, new GroupInvitation(inv.id(), inv.groupId(), inv.inviter(),
                inv.target(), inv.createdAt(), status));
    }

    @Override
    public void deleteByGroup(String groupId) {
        String key = norm(groupId);
        invitations.values().removeIf(inv -> inv.groupId().equals(key));
    }
}
