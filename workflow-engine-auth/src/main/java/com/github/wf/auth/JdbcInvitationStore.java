package com.github.wf.auth;

import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Locale;
import java.util.Optional;

/**
 * JDBC-backed invitation store. The table is created idempotently, like
 * {@link JdbcGroupStore}.
 */
public class JdbcInvitationStore implements InvitationStore {

    private final JdbcTemplate jdbc;

    public JdbcInvitationStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        initSchema();
    }

    private void initSchema() {
        jdbc.execute("CREATE TABLE IF NOT EXISTS auth_group_invitation (" +
                "invite_id VARCHAR(36) NOT NULL, " +
                "group_id VARCHAR(64) NOT NULL, " +
                "inviter VARCHAR(64) NOT NULL, " +
                "target VARCHAR(64) NOT NULL, " +
                "created_at BIGINT NOT NULL, " +
                "status VARCHAR(16) NOT NULL, " +
                "PRIMARY KEY (invite_id))");
    }

    private static String norm(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private static GroupInvitation map(java.sql.ResultSet rs, int n) throws java.sql.SQLException {
        return new GroupInvitation(rs.getString("invite_id"), rs.getString("group_id"),
                rs.getString("inviter"), rs.getString("target"),
                rs.getLong("created_at"), rs.getString("status"));
    }

    @Override
    public void create(GroupInvitation invitation) {
        jdbc.update("INSERT INTO auth_group_invitation " +
                        "(invite_id, group_id, inviter, target, created_at, status) VALUES (?, ?, ?, ?, ?, ?)",
                invitation.id(), norm(invitation.groupId()), norm(invitation.inviter()),
                norm(invitation.target()), invitation.createdAt(), invitation.status());
    }

    @Override
    public Optional<GroupInvitation> find(String id) {
        List<GroupInvitation> rows = jdbc.query(
                "SELECT invite_id, group_id, inviter, target, created_at, status " +
                        "FROM auth_group_invitation WHERE invite_id = ?",
                JdbcInvitationStore::map, id);
        return rows.stream().findFirst();
    }

    @Override
    public List<GroupInvitation> listPendingByTarget(String username) {
        return jdbc.query(
                "SELECT invite_id, group_id, inviter, target, created_at, status " +
                        "FROM auth_group_invitation WHERE target = ? AND status = 'PENDING' ORDER BY created_at",
                JdbcInvitationStore::map, norm(username));
    }

    @Override
    public List<GroupInvitation> listByGroup(String groupId) {
        return jdbc.query(
                "SELECT invite_id, group_id, inviter, target, created_at, status " +
                        "FROM auth_group_invitation WHERE group_id = ? ORDER BY created_at",
                JdbcInvitationStore::map, norm(groupId));
    }

    @Override
    public Optional<GroupInvitation> findPending(String groupId, String target) {
        List<GroupInvitation> rows = jdbc.query(
                "SELECT invite_id, group_id, inviter, target, created_at, status " +
                        "FROM auth_group_invitation WHERE group_id = ? AND target = ? AND status = 'PENDING'",
                JdbcInvitationStore::map, norm(groupId), norm(target));
        return rows.stream().findFirst();
    }

    @Override
    public void updateStatus(String id, String status) {
        jdbc.update("UPDATE auth_group_invitation SET status = ? WHERE invite_id = ?", status, id);
    }

    @Override
    public void deleteByGroup(String groupId) {
        jdbc.update("DELETE FROM auth_group_invitation WHERE group_id = ?", norm(groupId));
    }
}
