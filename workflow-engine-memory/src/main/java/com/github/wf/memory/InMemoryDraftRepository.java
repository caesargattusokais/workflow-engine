package com.github.wf.memory;

import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

/** In-memory draft repository — used with 'memory' profile. Mirrors JdbcDraftRepository API. */
public class InMemoryDraftRepository implements DraftRepository {
    private final List<Map<String, Object>> drafts = new CopyOnWriteArrayList<>();

    /**
     * Same predicate as JdbcDraftRepository.visibility(): strict per-space —
     * selected groups show only group-stamped drafts; no group shows only the
     * caller's own private drafts.
     */
    private static boolean visible(Map<String, Object> d, String userId, List<String> groupIds) {
        Object groupId = d.get("_groupId");
        if (groupIds != null && !groupIds.isEmpty()) {
            return groupId != null && groupIds.contains(groupId.toString());
        }
        return userId.equals(d.get("_userId")) && (groupId == null || groupId.toString().isEmpty());
    }

    public List<Map<String, Object>> listByUser(String userId) {
        return drafts.stream().filter(d -> userId.equals(d.get("_userId"))).toList();
    }
    public Map<String, Object> findById(String userId, String id) {
        return drafts.stream().filter(d -> id.equals(d.get("id")) && userId.equals(d.get("_userId")))
            .findFirst().orElseThrow(() -> new RuntimeException("Draft not found: " + id));
    }
    public Map<String, Object> create(String userId, String name) { return create(userId, null, name); }

    @Override
    public Map<String, Object> create(String userId, String groupId, String name) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", UUID.randomUUID().toString().substring(0, 8));
        d.put("_userId", userId); d.put("_groupId", groupId); d.put("name", name);
        d.put("nodes", List.of()); d.put("edges", List.of());
        d.put("version", 1); d.put("createdAt", System.currentTimeMillis());
        drafts.add(d); return d;
    }
    public Map<String, Object> copy(String userId, String originalId, String newName) {
        return copy(userId, null, originalId, newName);
    }
    @Override
    public Map<String, Object> copy(String userId, String groupId, String originalId, String newName) {
        var orig = findById(userId, originalId);
        Map<String, Object> d = new LinkedHashMap<>(orig);
        d.put("id", UUID.randomUUID().toString().substring(0, 8));
        d.put("_groupId", groupId);
        d.put("name", newName); d.put("version", 1); d.put("createdAt", System.currentTimeMillis());
        drafts.add(d); return d;
    }
    public Map<String, Object> importDraft(String userId, String name, List<?> nodes, List<?> edges) {
        return importDraft(userId, null, name, nodes, edges);
    }
    @Override
    public Map<String, Object> importDraft(String userId, String groupId, String name, List<?> nodes, List<?> edges) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("id", UUID.randomUUID().toString().substring(0, 8));
        d.put("_userId", userId); d.put("_groupId", groupId); d.put("name", name);
        d.put("nodes", nodes); d.put("edges", edges);
        d.put("version", 1); d.put("createdAt", System.currentTimeMillis());
        drafts.add(d); return d;
    }
    public void updateName(String userId, String id, String name) { findById(userId, id).put("name", name); }
    public void updateNodes(String userId, String id, Object nodes) { findById(userId, id).put("nodes", nodes); }
    public void updateEdges(String userId, String id, Object edges) { findById(userId, id).put("edges", edges); }
    public void updateVersion(String userId, String id, int version) { findById(userId, id).put("version", version); }

    // The by-id variants are used by controllers that already passed the
    // visibility check; the interface defaults throw, so implement them here.
    private Map<String, Object> findAnyById(String id) {
        return drafts.stream().filter(d -> id.equals(d.get("id"))).findFirst()
                .orElseThrow(() -> new RuntimeException("Draft not found: " + id));
    }
    @Override public void updateNodesById(String id, Object nodes) { findAnyById(id).put("nodes", nodes); }
    @Override public void updateEdgesById(String id, Object edges) { findAnyById(id).put("edges", edges); }
    @Override public void updateVersionById(String id, int version) { findAnyById(id).put("version", version); }

    public void delete(String userId, String id) { drafts.removeIf(d -> id.equals(d.get("id"))); }
    public boolean nameExists(String userId, String name, String excludeId) {
        return drafts.stream().anyMatch(d -> userId.equals(d.get("_userId")) && name.equals(d.get("name")) && !d.get("id").equals(excludeId));
    }

    // ── Group sharing ────────────────────────────────────────────────────
    @Override
    public List<Map<String, Object>> listVisible(String userId, List<String> groupIds) {
        return drafts.stream().filter(d -> visible(d, userId, groupIds))
                .sorted(Comparator.comparing((Map<String, Object> d) -> (Long) d.get("createdAt")).reversed())
                .toList();
    }

    @Override
    public long countVisible(String userId, List<String> groupIds) {
        return drafts.stream().filter(d -> visible(d, userId, groupIds)).count();
    }

    @Override
    public Map<String, Object> findVisibleById(String userId, List<String> groupIds, String id) {
        return drafts.stream().filter(d -> id.equals(d.get("id")) && visible(d, userId, groupIds))
                .findFirst().orElse(null);
    }

    @Override
    public void updateName(String userId, List<String> groupIds, String id, String name) {
        Map<String, Object> d = findVisibleById(userId, groupIds, id);
        if (d != null) d.put("name", name);
    }

    @Override
    public void deleteVisible(String userId, List<String> groupIds, String id) {
        drafts.removeIf(d -> id.equals(d.get("id")) && visible(d, userId, groupIds));
    }
}
