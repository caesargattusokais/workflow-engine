package com.github.wf.auth;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.*;

class GroupServiceTest {

    private final Set<String> usedGroups = new HashSet<>();
    private InMemoryUserStore users;
    private InMemoryInvitationStore invitations;
    private GroupService service;
    private AuthUser admin;
    private AuthUser groupAdmin;
    private AuthUser member;
    private AuthUser outsider;

    @BeforeEach
    void setUp() {
        AuthProperties props = new AuthProperties();
        users = new InMemoryUserStore(props);
        GroupStore groupStore = new InMemoryGroupStore(props);
        // g1 comes from the configured memberships; register its metadata like
        // a real deployment would (JdbcGroupStore.registerConfigured does it).
        groupStore.create(new GroupInfo("g1", "G1", "", "config", 0));
        invitations = new InMemoryInvitationStore();
        service = new GroupService(users, groupStore, usedGroups::contains, invitations);

        admin = principal("admin", List.of("ADMIN"), List.of(), List.of());
        groupAdmin = principal("gadmin", List.of("USER"), List.of("g1"), List.of("g1"));
        member = principal("member", List.of("USER"), List.of("g1"), List.of());
        outsider = principal("outsider", List.of("USER"), List.of(), List.of());
        for (AuthUser u : List.of(admin, groupAdmin, member, outsider)) users.put(u, "pass1234");
    }

    private static AuthUser principal(String name, List<String> roles,
                                      List<String> groups, List<String> adminGroups) {
        return new AuthUser(name, name, null, roles, groups, adminGroups, true);
    }

    private static GroupException errorOf(org.assertj.core.api.ThrowableAssert.ThrowingCallable action) {
        return catchThrowableOfType(action, GroupException.class);
    }

    /** Invite on behalf of {@code inviter} and have {@code target} accept it. */
    private void inviteAndAccept(AuthUser inviter, String groupId, AuthUser target) {
        service.invite(inviter, groupId, target.getUsername());
        List<GroupService.InviteView> mine = service.myInvitations(target);
        assertThat(mine).hasSize(1);
        service.acceptInvitation(target, mine.get(0).id());
    }

    @Test
    void anySignedInUserCanCreateGroupAndInvitesMembers() {
        GroupInfo created = service.create(member, "g2", "Group Two", "desc");
        assertThat(created.id()).isEqualTo("g2");
        assertThat(created.name()).isEqualTo("Group Two");
        assertThat(created.createdBy()).isEqualTo("member");

        AuthUser stored = users.findByUsername("member").orElseThrow().user();
        assertThat(stored.getGroups()).contains("g2");
        assertThat(stored.getAdminGroups()).contains("g2");

        // Pulling someone in creates an invitation — membership needs consent.
        service.invite(member, "g2", "outsider");
        assertThat(users.findByUsername("outsider").orElseThrow().user().getGroups()).doesNotContain("g2");
        service.acceptInvitation(outsider, service.myInvitations(outsider).get(0).id());
        assertThat(users.findByUsername("outsider").orElseThrow().user().getGroups()).contains("g2");
    }

    @Test
    void onlyCreatorOrGlobalAdminCanDeleteGroup() {
        service.create(member, "g3", "G3", "");
        assertThat(errorOf(() -> service.delete(outsider, "g3")).status()).isEqualTo(403);
        assertThat(errorOf(() -> service.delete(groupAdmin, "g3")).status()).isEqualTo(403);

        // The creator must leave first: they are automatically a group admin/member.
        service.leave(member, "g3");
        service.delete(admin, "g3"); // global admin may delete another user's group

        service.create(outsider, "g4", "G4", "");
        service.leave(outsider, "g4");
        service.delete(outsider, "g4"); // creator may delete their own empty group
        assertThat(service.list(outsider)).isEmpty();
    }

    @Test
    void duplicateGroupIdRejected() {
        service.create(admin, "g2", "G2", "");
        GroupException e = errorOf(() -> service.create(admin, "g2", "dup", ""));
        assertThat(e.status()).isEqualTo(409);
        assertThat(e.getMessage()).contains("已存在");
    }

    @Test
    void joiningRequiresTheTargetConsent() {
        // The invitation alone does not grant membership.
        service.invite(groupAdmin, "g1", "outsider");
        assertThat(users.findByUsername("outsider").orElseThrow().user().getGroups()).doesNotContain("g1");
        assertThat(service.myInvitations(outsider)).hasSize(1);

        // Unknown invitation ids are not found.
        assertThat(errorOf(() -> service.acceptInvitation(member, "nope")).status()).isEqualTo(404);

        // Duplicate pending invitations are rejected.
        GroupException dup = errorOf(() -> service.invite(groupAdmin, "g1", "outsider"));
        assertThat(dup.status()).isEqualTo(409);

        // The target can refuse — and stays out of the group.
        String inviteId = service.myInvitations(outsider).get(0).id();
        service.rejectInvitation(outsider, inviteId);
        assertThat(users.findByUsername("outsider").orElseThrow().user().getGroups()).doesNotContain("g1");
        assertThat(service.myInvitations(outsider)).isEmpty();

        // After a rejection the group admin may invite again.
        service.invite(groupAdmin, "g1", "outsider");
        assertThat(service.myInvitations(outsider)).hasSize(1);
    }

    @Test
    void inviterCanCancelPendingInvitation() {
        service.invite(groupAdmin, "g1", "outsider");
        String inviteId = service.myInvitations(outsider).get(0).id();
        // An unrelated member cannot cancel it.
        assertThat(errorOf(() -> service.cancelInvitation(member, inviteId)).status()).isEqualTo(403);
        service.cancelInvitation(groupAdmin, inviteId);
        assertThat(service.myInvitations(outsider)).isEmpty();
        // A cancelled invitation can be replaced by a fresh one.
        service.invite(groupAdmin, "g1", "outsider");
        assertThat(service.myInvitations(outsider)).hasSize(1);
    }

    @Test
    void acceptingProcessedInvitationAndInvitingExistingMemberFails() {
        inviteAndAccept(groupAdmin, "g1", outsider);
        assertThat(users.findByUsername("outsider").orElseThrow().user().getGroups()).contains("g1");
        GroupException again = errorOf(() -> service.invite(groupAdmin, "g1", "outsider"));
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.getMessage()).contains("已经是群成员");

        // A processed invitation cannot be accepted twice.
        String inviteId = invitations.listByGroup("g1").stream()
                .filter(i -> GroupInvitation.ACCEPTED.equals(i.status())).findFirst().orElseThrow().id();
        GroupException replay = errorOf(() -> service.acceptInvitation(outsider, inviteId));
        assertThat(replay.status()).isEqualTo(409);
    }

    @Test
    void groupAdminManagesMembersButCannotRemoveAnotherGroupAdmin() {
        inviteAndAccept(groupAdmin, "g1", outsider);
        assertThat(users.findByUsername("outsider").orElseThrow().user().getGroups()).contains("g1");
        // group admin cannot revoke a group admin
        GroupException e = errorOf(() -> service.removeMember(groupAdmin, "g1", "gadmin"));
        assertThat(e.status()).isEqualTo(403);
        // ... but can remove an ordinary member
        service.removeMember(groupAdmin, "g1", "outsider");
        assertThat(users.findByUsername("outsider").orElseThrow().user().getGroups()).doesNotContain("g1");
    }

    @Test
    void ordinaryMemberCannotManageMembers() {
        GroupException add = errorOf(() -> service.invite(member, "g1", "outsider"));
        assertThat(add.status()).isEqualTo(403);
        GroupException remove = errorOf(() -> service.removeMember(member, "g1", "gadmin"));
        assertThat(remove.status()).isEqualTo(403);
    }

    @Test
    void memberCanLeaveVoluntarily() {
        service.leave(member, "g1");
        assertThat(users.findByUsername("member").orElseThrow().user().getGroups()).doesNotContain("g1");
        GroupException again = errorOf(() -> service.leave(member, "g1"));
        assertThat(again.status()).isEqualTo(404);
    }

    @Test
    void groupAdminsAndGlobalAdminsAppointAndRevokeAdmins() {
        // Appointing must not bypass the invite flow: the target is not a member yet.
        GroupException notMember = errorOf(() -> service.setAdmin(groupAdmin, "g1", "outsider", true));
        assertThat(notMember.status()).isEqualTo(409);
        assertThat(notMember.getMessage()).contains("请先邀请");

        // ordinary members cannot grant admin rights
        assertThat(errorOf(() -> service.setAdmin(member, "g1", "outsider", true)).status()).isEqualTo(403);

        // a group admin cannot demote themselves while they are the only admin
        GroupException lastAdmin = errorOf(() -> service.setAdmin(groupAdmin, "g1", "gadmin", false));
        assertThat(lastAdmin.status()).isEqualTo(409);
        assertThat(lastAdmin.getMessage()).contains("至少保留一名管理员");

        // after the target joined via invitation, they can be appointed
        inviteAndAccept(groupAdmin, "g1", outsider);
        service.setAdmin(groupAdmin, "g1", "outsider", true);
        AuthUser promoted = users.findByUsername("outsider").orElseThrow().user();
        assertThat(promoted.getAdminGroups()).contains("g1");

        // with two admins, self-demotion (退位) is allowed and keeps membership
        service.setAdmin(groupAdmin, "g1", "gadmin", false);
        AuthUser demoted = users.findByUsername("gadmin").orElseThrow().user();
        assertThat(demoted.getAdminGroups()).doesNotContain("g1");
        assertThat(demoted.getGroups()).contains("g1");

        // the global ADMIN may always demote, even the last remaining admin
        service.setAdmin(admin, "g1", "outsider", false);
        assertThat(users.findByUsername("outsider").orElseThrow().user().getAdminGroups()).doesNotContain("g1");
    }

    @Test
    void listingIsScopedToMembership() {
        service.create(admin, "g2", "Group Two", "");
        assertThat(service.list(groupAdmin)).extracting(v -> v.group().id()).containsExactly("g1");
        assertThat(service.list(member)).extracting(v -> v.group().id()).containsExactly("g1");
        assertThat(service.list(outsider)).isEmpty();
        // The global admin sees every group: the configured g1 plus the new g2.
        assertThat(service.list(admin)).extracting(v -> v.group().id())
                .containsExactlyInAnyOrder("g1", "g2");
        assertThat(service.members(member, "g1")).extracting(GroupService.MemberView::username)
                .containsExactlyInAnyOrder("gadmin", "member");
        assertThat(errorOf(() -> service.members(outsider, "g1")).status()).isEqualTo(404);
    }

    @Test
    void deletionRequiresNoMembersAndNoOwnedData() {
        service.create(admin, "g7", "G7", "");
        service.create(admin, "g8", "G8", "");
        GroupException withMembers = errorOf(() -> service.delete(admin, "g7"));
        assertThat(withMembers.status()).isEqualTo(409);
        assertThat(withMembers.getMessage()).contains("成员");

        service.leave(admin, "g8"); // creator auto-joined; empty the group first
        usedGroups.add("g8");
        GroupException withData = errorOf(() -> service.delete(admin, "g8"));
        assertThat(withData.status()).isEqualTo(409);
        assertThat(withData.getMessage()).contains("实例");

        usedGroups.remove("g8");
        service.delete(admin, "g8");
        assertThat(errorOf(() -> service.delete(admin, "g7")).status()).isEqualTo(409);
    }

    @Test
    void deletingGroupDropsItsPendingInvitations() {
        service.create(member, "g5", "G5", "");
        service.invite(member, "g5", "outsider");
        assertThat(service.myInvitations(outsider)).hasSize(1);
        service.leave(member, "g5");
        service.delete(member, "g5");
        assertThat(service.myInvitations(outsider)).isEmpty();
    }

    @Test
    void unknownTargetUserRejected() {
        assertThat(errorOf(() -> service.invite(groupAdmin, "g1", "ghost")).status()).isEqualTo(404);
        assertThat(errorOf(() -> service.setAdmin(admin, "g1", "ghost", true)).status()).isEqualTo(404);
    }
}
