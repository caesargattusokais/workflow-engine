package com.github.wf.auth;

/**
 * A pending group invitation: a group admin pulls someone in, but the target
 * keeps the right to refuse. Lifecycle: PENDING → ACCEPTED / REJECTED /
 * CANCELLED. Terminal rows are kept for audit; only PENDING rows gate
 * duplicate invitations.
 */
public record GroupInvitation(String id, String groupId, String inviter, String target,
                              long createdAt, String status) {

    public static final String PENDING = "PENDING";
    public static final String ACCEPTED = "ACCEPTED";
    public static final String REJECTED = "REJECTED";
    public static final String CANCELLED = "CANCELLED";
}
