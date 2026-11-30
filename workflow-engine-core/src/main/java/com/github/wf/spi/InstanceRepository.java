package com.github.wf.spi;

import com.github.wf.engine.Execution;
import com.github.wf.model.HistoricActivity;
import com.github.wf.model.InstanceStats;
import com.github.wf.model.ProcessInstance;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;

public interface InstanceRepository {
    void save(ProcessInstance instance);
    ProcessInstance findById(String id);
    void update(ProcessInstance instance);
    List<ProcessInstance> findByDefinitionId(String definitionId);
    default List<ProcessInstance> findByDefinitionIdPaginated(String definitionId, int page, int size, String status) {
        return findByDefinitionId(definitionId).stream()
            .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
            .skip((long)(page-1)*size).limit(size).toList();
    }
    default long countByDefinitionId(String definitionId) {
        return findByDefinitionId(definitionId).size();
    }
    default List<ProcessInstance> findAll() { return List.of(); }
    default List<ProcessInstance> findAllPaginated(int page, int size, String status) {
        return findAll().stream()
            .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
            .skip((long)(page-1)*size).limit(size).toList();
    }
    default long count() { return findAll().size(); }
    default long count(String status) {
        return findAll().stream()
            .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
            .count();
    }
    /** Owner-scoped pagination — filter by user BEFORE slicing, so a small owner's
     *  instances are not hidden behind another tenant's rows on page 1. */
    default List<ProcessInstance> findAllPaginated(int page, int size, String status, String userId) {
        return findAll().stream()
            .filter(i -> userId == null || userId.equals(i.getVariable("_userId")))
            .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
            .skip((long)(page-1)*size).limit(size).toList();
    }
    default List<ProcessInstance> findByDefinitionIdPaginated(String definitionId, int page, int size, String status, String userId) {
        return findByDefinitionId(definitionId).stream()
            .filter(i -> userId == null || userId.equals(i.getVariable("_userId")))
            .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
            .skip((long)(page-1)*size).limit(size).toList();
    }
    /** Count optionally scoped to the owning user ({@code _userId} variable); {@code null} = all users. */
    default long count(String status, String userId) {
        return findAll().stream()
            .filter(i -> userId == null || userId.equals(i.getVariable("_userId")))
            .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
            .count();
    }
    /** Count by definition, optionally scoped to the owning user; {@code null} = all users. */
    default long countByDefinitionId(String definitionId, String userId) {
        return findByDefinitionId(definitionId).stream()
            .filter(i -> userId == null || userId.equals(i.getVariable("_userId")))
            .count();
    }
    default InstanceStats getStats() { return getStats(null); }

    /** Stats optionally scoped to the owning user ({@code _userId} variable); {@code null} = all users. */
    default InstanceStats getStats(String userId) {
        InstanceStats s = new InstanceStats();
        for (ProcessInstance i : findAll()) {
            if (userId != null && !userId.equals(i.getVariable("_userId"))) continue;
            s.setTotal(s.getTotal() + 1);
            switch (i.getStatus()) {
                case RUNNING: s.setRunning(s.getRunning() + 1); break;
                case COMPLETED: s.setCompleted(s.getCompleted() + 1); break;
                case SUSPENDED: s.setSuspended(s.getSuspended() + 1); break;
                case TERMINATED: s.setTerminated(s.getTerminated() + 1); break;
            }
            s.getByDefinition().computeIfAbsent(i.getDefinitionId(), k -> new java.util.LinkedHashMap<>())
                .merge(i.getStatus().name(), 1L, Long::sum);
            if (i.getCompletedAt() != null) {
                long dur = i.getCompletedAt().toEpochMilli() - i.getCreatedAt().toEpochMilli();
                double old = s.getAvgDurationMs();
                s.setAvgDurationMs(old == 0 ? dur : (old + dur) / 2);
            }
        }
        return s;
    }
    /** Stats for a single definition — scoped to the user who owns the draft */
    default InstanceStats getStatsByDefinition(String definitionId) { return getStatsByDefinition(definitionId, null); }

    /** Stats for a single definition, optionally scoped to the owning user; {@code null} = all users. */
    default InstanceStats getStatsByDefinition(String definitionId, String userId) {
        InstanceStats s = new InstanceStats();
        for (ProcessInstance i : findAll()) {
            if (!definitionId.equals(i.getDefinitionId())) continue;
            if (userId != null && !userId.equals(i.getVariable("_userId"))) continue;
            s.setTotal(s.getTotal() + 1);
            switch (i.getStatus()) {
                case RUNNING: s.setRunning(s.getRunning() + 1); break;
                case COMPLETED: s.setCompleted(s.getCompleted() + 1); break;
                case SUSPENDED: s.setSuspended(s.getSuspended() + 1); break;
                case TERMINATED: s.setTerminated(s.getTerminated() + 1); break;
            }
            if (i.getCompletedAt() != null) {
                long dur = i.getCompletedAt().toEpochMilli() - i.getCreatedAt().toEpochMilli();
                double old = s.getAvgDurationMs();
                s.setAvgDurationMs(old == 0 ? dur : (old + dur) / 2);
            }
        }
        return s;
    }

    /** Return per-definitionId counts: {defId: {running: N, total: N}} */
    default Map<String, Map<String, Long>> getSummary() { return getSummary(null); }

    /** Per-definitionId counts, optionally scoped to the owning user; {@code null} = all users. */
    default Map<String, Map<String, Long>> getSummary(String userId) {
        Map<String, Map<String, Long>> result = new java.util.LinkedHashMap<>();
        for (ProcessInstance i : findAll()) {
            if (userId != null && !userId.equals(i.getVariable("_userId"))) continue;
            result.computeIfAbsent(i.getDefinitionId(), k -> {
                var m = new java.util.LinkedHashMap<String, Long>();
                m.put("running", 0L); m.put("total", 0L);
                return m;
            });
            var m = result.get(i.getDefinitionId());
            m.put("total", m.get("total") + 1);
            if (i.isRunning()) m.put("running", m.get("running") + 1);
        }
        return result;
    }

    // ── Group-shared visibility ──────────────────────────────────────────
    // Strict per-space isolation: a selected group shows ONLY instances
    // tagged with that group; no group selected shows only the caller's own
    // un-tagged (private) instances. JDBC implementations override these to
    // push the predicate into SQL; defaults keep InMemory/tests working.
    // Per-instance access guards (detail/WS) use GroupScope.isVisible, which
    // still honours ownership regardless of the selected space.

    default boolean isVisibleTo(ProcessInstance i, String userId, Collection<String> groupIds) {
        if (i == null) return false;
        Object group = i.getVariable(com.github.wf.engine.InternalVars.GROUP_KEY);
        if (groupIds != null && !groupIds.isEmpty()) {
            return group != null && groupIds.contains(group.toString());
        }
        if (userId != null && userId.equals(i.getVariable(com.github.wf.engine.InternalVars.OWNER_KEY))) {
            return group == null || group.toString().isEmpty();
        }
        return false;
    }

    default List<ProcessInstance> findVisible(String userId, Collection<String> groupIds, String definitionId) {
        List<ProcessInstance> out = new ArrayList<>();
        for (ProcessInstance i : findAll()) {
            if (definitionId != null && !definitionId.equals(i.getDefinitionId())) continue;
            if (isVisibleTo(i, userId, groupIds)) out.add(i);
        }
        return out;
    }

    default List<ProcessInstance> findVisiblePaginated(String userId, Collection<String> groupIds,
                                                       String definitionId, int page, int size, String status) {
        return findVisible(userId, groupIds, definitionId).stream()
                .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
                .skip((long) (page - 1) * size).limit(size).toList();
    }

    default long countVisible(String userId, Collection<String> groupIds, String definitionId, String status) {
        return findVisible(userId, groupIds, definitionId).stream()
                .filter(i -> status == null || status.isEmpty() || i.getStatus().name().equals(status))
                .count();
    }

    default InstanceStats getVisibleStats(String userId, Collection<String> groupIds, String definitionId) {
        InstanceStats s = new InstanceStats();
        for (ProcessInstance i : findVisible(userId, groupIds, definitionId)) {
            s.setTotal(s.getTotal() + 1);
            switch (i.getStatus()) {
                case RUNNING: s.setRunning(s.getRunning() + 1); break;
                case COMPLETED: s.setCompleted(s.getCompleted() + 1); break;
                case SUSPENDED: s.setSuspended(s.getSuspended() + 1); break;
                case TERMINATED: s.setTerminated(s.getTerminated() + 1); break;
            }
            s.getByDefinition().computeIfAbsent(i.getDefinitionId(), k -> new java.util.LinkedHashMap<>())
                .merge(i.getStatus().name(), 1L, Long::sum);
            if (i.getCompletedAt() != null) {
                long dur = i.getCompletedAt().toEpochMilli() - i.getCreatedAt().toEpochMilli();
                double old = s.getAvgDurationMs();
                s.setAvgDurationMs(old == 0 ? dur : (old + dur) / 2);
            }
        }
        return s;
    }

    default Map<String, Map<String, Long>> getVisibleSummary(String userId, Collection<String> groupIds) {
        Map<String, Map<String, Long>> result = new java.util.LinkedHashMap<>();
        for (ProcessInstance i : findVisible(userId, groupIds, null)) {
            result.computeIfAbsent(i.getDefinitionId(), k -> {
                var m = new java.util.LinkedHashMap<String, Long>();
                m.put("running", 0L); m.put("total", 0L);
                return m;
            });
            var m = result.get(i.getDefinitionId());
            m.put("total", m.get("total") + 1);
            if (i.isRunning()) m.put("running", m.get("running") + 1);
        }
        return result;
    }

    default void deleteById(String id) {}

    void saveExecution(Execution execution);
    Execution findExecutionById(String id);
    /** Find all non-completed executions (both ACTIVE and WAITING) for an instance. */
    List<Execution> findActiveExecutions(String instanceId);
    List<Execution> findExecutionsByParentId(String parentExecutionId);
    void updateExecution(Execution execution);

    void saveHistoricActivity(HistoricActivity activity);
    List<HistoricActivity> findHistory(String instanceId);

    /** Find all WAITING executions with pending timer/retry states (for recovery). */
    default List<Execution> findPendingTimerRetry() {
        List<Execution> result = new java.util.ArrayList<>();
        for (ProcessInstance i : findAll()) {
            if (!i.isRunning()) continue;
            for (Execution e : findActiveExecutions(i.getId())) {
                if (e.isWaiting() && (e.isTimerPending() || e.isRetryPending())) {
                    result.add(e);
                }
            }
        }
        return result;
    }
}
