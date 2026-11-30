package com.github.wf.auth;

import java.util.List;
import java.util.Optional;

/**
 * Storage for group invitations. Targeted users keep the right to refuse, so
 * "pulling someone in" only creates a PENDING row here — membership is granted
 * exclusively when the target accepts.
 */
public interface InvitationStore {

    /** Insert a new invitation. The id must be unique. */
    void create(GroupInvitation invitation);

    Optional<GroupInvitation> find(String id);

    /** PENDING invitations addressed to the user, oldest first. */
    List<GroupInvitation> listPendingByTarget(String username);

    /** All invitations of a group (any status), oldest first. */
    List<GroupInvitation> listByGroup(String groupId);

    /** The PENDING invitation for this group/target pair, if any. */
    Optional<GroupInvitation> findPending(String groupId, String target);

    /** Move an invitation to a terminal status (ACCEPTED / REJECTED / CANCELLED). */
    void updateStatus(String id, String status);

    /** Drop every invitation of a group — used when the group is deleted. */
    void deleteByGroup(String groupId);
}
