package com.github.wf.memory;

import com.github.wf.engine.Execution;
import com.github.wf.engine.InternalVars;
import com.github.wf.model.*;
import com.github.wf.spi.InstanceRepository;
import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * JDBC-backed InstanceRepository with write-through cache.
 * Cache holds the SAME object references (like InMemory mode),
 * so all mutations are instantly visible everywhere.
 * DB writes happen synchronously for persistence.
 */
public class JdbcInstanceRepository implements InstanceRepository {

    private final JdbcTemplate jdbc;
    private static final Gson gson = new Gson();

    // Write-through caches — same references as InMemory mode
    private final Map<String, ProcessInstance> instances = new ConcurrentHashMap<>();
    private final Map<String, Execution> executions = new ConcurrentHashMap<>();
    public JdbcInstanceRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Load running instances from DB — must be called after schema.sql has been executed */
    public void init() {
        loadRunning();
    }

    private void loadRunning() {
        List<String> runningIds = new ArrayList<>();
        jdbc.query("SELECT * FROM process_instance WHERE status = 'RUNNING'", (rs) -> {
            ProcessInstance inst = mapInstance(rs);
            instances.put(inst.getId(), inst);
            runningIds.add(inst.getId());
        });
        // Only load executions for RUNNING instances
        for (String id : runningIds) {
            jdbc.query("SELECT * FROM execution WHERE instance_id = ?", (rs) -> {
                Execution exec = mapExecution(rs);
                executions.put(exec.getId(), exec);
            }, id);
        }
    }

    // ── ProcessInstance ─────────────────

    @Override
    public void save(ProcessInstance instance) {
        instances.put(instance.getId(), instance);
        writeToDb(instance);
    }

    @Override
    public ProcessInstance findById(String id) {
        ProcessInstance inst = instances.get(id);
        if (inst != null) return inst;
        // Fallback: query DB for completed/terminated/suspended instances
        List<ProcessInstance> list = jdbc.query(
            "SELECT * FROM process_instance WHERE id = ?",
            (rs, rowNum) -> mapInstance(rs), id);
        return list.isEmpty() ? null : list.get(0);
    }

    @Override
    public void update(ProcessInstance instance) {
        if (instance.isRunning()) {
            instances.put(instance.getId(), instance);
        } else {
            // Evict from cache — no longer running, engine won't modify it anymore
            instances.remove(instance.getId());
            // Also evict its executions
            executions.values().removeIf(e -> e.getInstanceId().equals(instance.getId()));
        }
        writeToDb(instance);
    }

    @Override
    public List<ProcessInstance> findByDefinitionId(String definitionId) {
        // Query DB for ALL instances (not just cached running ones)
        return jdbc.query(
            "SELECT * FROM process_instance WHERE definition_id = ? ORDER BY created_at DESC",
            (rs, rowNum) -> mapInstance(rs), definitionId);
    }

    @Override
    public List<ProcessInstance> findByDefinitionIdPaginated(String definitionId, int page, int size, String status) {
        boolean hasStatus = status != null && !status.isEmpty();
        String sql = "SELECT * FROM process_instance WHERE definition_id = ?" +
            (hasStatus ? " AND status = ?" : "") + " ORDER BY created_at DESC LIMIT ? OFFSET ?";
        Object[] params = hasStatus
            ? new Object[]{definitionId, status, size, (page - 1) * size}
            : new Object[]{definitionId, size, (page - 1) * size};
        return jdbc.query(sql, (rs, rowNum) -> mapInstance(rs), params);
    }

    @Override
    public List<ProcessInstance> findByDefinitionIdPaginated(String definitionId, int page, int size, String status, String userId) {
        if (userId == null) return findByDefinitionIdPaginated(definitionId, page, size, status);
        boolean hasStatus = status != null && !status.isEmpty();
        String sql = "SELECT * FROM process_instance WHERE definition_id = ? AND user_id = ?" +
            (hasStatus ? " AND status = ?" : "") + " ORDER BY created_at DESC LIMIT ? OFFSET ?";
        Object[] params = hasStatus
            ? new Object[]{definitionId, userId, status, size, (page - 1) * size}
            : new Object[]{definitionId, userId, size, (page - 1) * size};
        return jdbc.query(sql, (rs, rowNum) -> mapInstance(rs), params);
    }

    @Override
    public long countByDefinitionId(String definitionId) {
        Long c = jdbc.queryForObject(
            "SELECT COUNT(*) FROM process_instance WHERE definition_id = ?", Long.class, definitionId);
        return c != null ? c : 0;
    }

    @Override
    public List<ProcessInstance> findAll() {
        Set<String> cached = new HashSet<>(instances.keySet());
        List<ProcessInstance> all = new ArrayList<>(instances.values());
        jdbc.query("SELECT * FROM process_instance WHERE status != 'RUNNING'", (rs) -> {
            ProcessInstance inst = mapInstance(rs);
            if (!cached.contains(inst.getId())) all.add(inst);
        });
        return all;
    }

    @Override
    public List<ProcessInstance> findAllPaginated(int page, int size, String status) {
        boolean hasStatus = status != null && !status.isEmpty();
        String sql = "SELECT * FROM process_instance" +
            (hasStatus ? " WHERE status = ?" : "") + " ORDER BY created_at DESC LIMIT ? OFFSET ?";
        return hasStatus
            ? jdbc.query(sql, (rs, rowNum) -> mapInstance(rs), status, size, (page - 1) * size)
            : jdbc.query(sql, (rs, rowNum) -> mapInstance(rs), size, (page - 1) * size);
    }

    @Override
    public List<ProcessInstance> findAllPaginated(int page, int size, String status, String userId) {
        if (userId == null) return findAllPaginated(page, size, status);
        boolean hasStatus = status != null && !status.isEmpty();
        String sql = "SELECT * FROM process_instance WHERE user_id = ?" +
            (hasStatus ? " AND status = ?" : "") + " ORDER BY created_at DESC LIMIT ? OFFSET ?";
        return hasStatus
            ? jdbc.query(sql, (rs, rowNum) -> mapInstance(rs), userId, status, size, (page - 1) * size)
            : jdbc.query(sql, (rs, rowNum) -> mapInstance(rs), userId, size, (page - 1) * size);
    }

    @Override
    public long count() {
        Long c = jdbc.queryForObject("SELECT COUNT(*) FROM process_instance", Long.class);
        return c != null ? c : 0;
    }

    @Override
    public long count(String status) {
        if (status == null || status.isEmpty()) return count();
        Long c = jdbc.queryForObject("SELECT COUNT(*) FROM process_instance WHERE status = ?", Long.class, status);
        return c != null ? c : 0;
    }

    /** SQL-level counts scoped to the owning user. */
    @Override
    public long count(String status, String userId) {
        if (userId == null) return count(status);
        boolean hasStatus = status != null && !status.isEmpty();
        Long c = hasStatus
            ? jdbc.queryForObject("SELECT COUNT(*) FROM process_instance WHERE user_id = ? AND status = ?", Long.class, userId, status)
            : jdbc.queryForObject("SELECT COUNT(*) FROM process_instance WHERE user_id = ?", Long.class, userId);
        return c != null ? c : 0;
    }

    /** SQL-level per-definition count scoped to the owning user. */
    @Override
    public long countByDefinitionId(String definitionId, String userId) {
        if (userId == null) return countByDefinitionId(definitionId);
        Long c = jdbc.queryForObject(
            "SELECT COUNT(*) FROM process_instance WHERE definition_id = ? AND user_id = ?", Long.class, definitionId, userId);
        return c != null ? c : 0;
    }

    @Override
    public com.github.wf.model.InstanceStats getStats() {
        var s = new com.github.wf.model.InstanceStats();
        // Status counts
        jdbc.query("SELECT status, COUNT(*) c FROM process_instance GROUP BY status", (rs) -> {
            String st = rs.getString("status"); long c = rs.getLong("c");
            s.setTotal(s.getTotal() + c);
            switch (com.github.wf.model.InstanceStatus.valueOf(st)) {
                case RUNNING -> s.setRunning(c);
                case COMPLETED -> s.setCompleted(c);
                case SUSPENDED -> s.setSuspended(c);
                case TERMINATED -> s.setTerminated(c);
            }
        });
        // Avg duration
        Double avg = jdbc.queryForObject(
            "SELECT AVG(completed_at - created_at) FROM process_instance WHERE completed_at IS NOT NULL", Double.class);
        if (avg != null) s.setAvgDurationMs(avg);
        // By definition
        jdbc.query("SELECT definition_id, status, COUNT(*) c FROM process_instance GROUP BY definition_id, status",
            (rs) -> {
                s.getByDefinition()
                    .computeIfAbsent(rs.getString("definition_id"), k -> new java.util.LinkedHashMap<>())
                    .put(rs.getString("status"), rs.getLong("c"));
            });
        return s;
    }

    /** SQL-level aggregation scoped to the owning user (user_id column). */
    @Override
    public com.github.wf.model.InstanceStats getStats(String userId) {
        if (userId == null) return getStats();
        var s = new com.github.wf.model.InstanceStats();
        jdbc.query("SELECT status, COUNT(*) c FROM process_instance WHERE user_id = ? GROUP BY status", (rs) -> {
            String st = rs.getString("status"); long c = rs.getLong("c");
            s.setTotal(s.getTotal() + c);
            switch (com.github.wf.model.InstanceStatus.valueOf(st)) {
                case RUNNING -> s.setRunning(c);
                case COMPLETED -> s.setCompleted(c);
                case SUSPENDED -> s.setSuspended(c);
                case TERMINATED -> s.setTerminated(c);
            }
        }, userId);
        Double avg = jdbc.queryForObject(
            "SELECT AVG(completed_at - created_at) FROM process_instance WHERE completed_at IS NOT NULL AND user_id = ?",
            Double.class, userId);
        if (avg != null) s.setAvgDurationMs(avg);
        jdbc.query("SELECT definition_id, status, COUNT(*) c FROM process_instance WHERE user_id = ? GROUP BY definition_id, status",
            (rs) -> {
                s.getByDefinition()
                    .computeIfAbsent(rs.getString("definition_id"), k -> new java.util.LinkedHashMap<>())
                    .put(rs.getString("status"), rs.getLong("c"));
            }, userId);
        return s;
    }

    @Override
    public com.github.wf.model.InstanceStats getStatsByDefinition(String definitionId) {
        var s = new com.github.wf.model.InstanceStats();
        jdbc.query("SELECT status, COUNT(*) c FROM process_instance WHERE definition_id = ? GROUP BY status", (rs) -> {
            String st = rs.getString("status"); long c = rs.getLong("c");
            s.setTotal(s.getTotal() + c);
            switch (com.github.wf.model.InstanceStatus.valueOf(st)) {
                case RUNNING -> s.setRunning(c);
                case COMPLETED -> s.setCompleted(c);
                case SUSPENDED -> s.setSuspended(c);
                case TERMINATED -> s.setTerminated(c);
            }
        }, definitionId);
        Double avg = jdbc.queryForObject(
            "SELECT AVG(completed_at - created_at) FROM process_instance WHERE completed_at IS NOT NULL AND definition_id = ?",
            Double.class, definitionId);
        if (avg != null) s.setAvgDurationMs(avg);
        return s;
    }

    /** SQL-level aggregation for one definition scoped to the owning user. */
    @Override
    public com.github.wf.model.InstanceStats getStatsByDefinition(String definitionId, String userId) {
        if (userId == null) return getStatsByDefinition(definitionId);
        var s = new com.github.wf.model.InstanceStats();
        jdbc.query("SELECT status, COUNT(*) c FROM process_instance WHERE definition_id = ? AND user_id = ? GROUP BY status", (rs) -> {
            String st = rs.getString("status"); long c = rs.getLong("c");
            s.setTotal(s.getTotal() + c);
            switch (com.github.wf.model.InstanceStatus.valueOf(st)) {
                case RUNNING -> s.setRunning(c);
                case COMPLETED -> s.setCompleted(c);
                case SUSPENDED -> s.setSuspended(c);
                case TERMINATED -> s.setTerminated(c);
            }
        }, definitionId, userId);
        Double avg = jdbc.queryForObject(
            "SELECT AVG(completed_at - created_at) FROM process_instance WHERE completed_at IS NOT NULL AND definition_id = ? AND user_id = ?",
            Double.class, definitionId, userId);
        if (avg != null) s.setAvgDurationMs(avg);
        return s;
    }

    @Override
    public List<com.github.wf.engine.Execution> findPendingTimerRetry() {
        return jdbc.query(
            "SELECT e.* FROM execution e INNER JOIN process_instance i ON e.instance_id = i.id " +
            "WHERE e.status = 'WAITING' AND i.status = 'RUNNING' " +
            "AND e.retry_state IN ('TIMER_PENDING', 'RETRY_PENDING')",
            (rs, rowNum) -> mapExecution(rs));
    }

    @Override
    public Map<String, Map<String, Long>> getSummary() {
        Map<String, Map<String, Long>> result = new LinkedHashMap<>();
        jdbc.query("SELECT definition_id, status, COUNT(*) c FROM process_instance GROUP BY definition_id, status",
            (rs) -> {
                String defId = rs.getString("definition_id");
                String st = rs.getString("status");
                long c = rs.getLong("c");
                result.computeIfAbsent(defId, k -> {
                    var m = new LinkedHashMap<String, Long>();
                    m.put("running", 0L); m.put("total", 0L);
                    return m;
                });
                var m = result.get(defId);
                m.put("total", m.get("total") + c);
                if ("RUNNING".equals(st)) m.put("running", m.get("running") + c);
            });
        return result;
    }

    /** SQL-level per-definition counts scoped to the owning user. */
    @Override
    public Map<String, Map<String, Long>> getSummary(String userId) {
        if (userId == null) return getSummary();
        Map<String, Map<String, Long>> result = new LinkedHashMap<>();
        jdbc.query("SELECT definition_id, status, COUNT(*) c FROM process_instance WHERE user_id = ? GROUP BY definition_id, status",
            (rs) -> {
                String defId = rs.getString("definition_id");
                String st = rs.getString("status");
                long c = rs.getLong("c");
                result.computeIfAbsent(defId, k -> {
                    var m = new LinkedHashMap<String, Long>();
                    m.put("running", 0L); m.put("total", 0L);
                    return m;
                });
                var m = result.get(defId);
                m.put("total", m.get("total") + c);
                if ("RUNNING".equals(st)) m.put("running", m.get("running") + c);
            }, userId);
        return result;
    }

    @Override
    public Map<String, Map<String, Long>> getVisibleSummary(String userId, java.util.Collection<String> groupIds) {
        Map<String, Map<String, Long>> result = new LinkedHashMap<>();
        StringBuilder sql = new StringBuilder("SELECT definition_id, status, COUNT(*) c FROM process_instance");
        java.util.List<Object> params = new java.util.ArrayList<>();
        visibilityWhere(userId, groupIds, sql, params);
        sql.append(" GROUP BY definition_id, status");
        jdbc.query(sql.toString(), (rs) -> {
            String defId = rs.getString("definition_id");
            String st = rs.getString("status");
            long c = rs.getLong("c");
            result.computeIfAbsent(defId, k -> {
                var m = new LinkedHashMap<String, Long>();
                m.put("running", 0L); m.put("total", 0L);
                return m;
            });
            var m = result.get(defId);
            m.put("total", m.get("total") + c);
            if ("RUNNING".equals(st)) m.put("running", m.get("running") + c);
        }, params.toArray());
        return result;
    }

    @Override
    public void deleteById(String id) {
        instances.remove(id);
        jdbc.update("DELETE FROM execution WHERE instance_id = ?", id);
        jdbc.update("DELETE FROM task WHERE instance_id = ?", id);
        jdbc.update("DELETE FROM historic_activity WHERE instance_id = ?", id);
        jdbc.update("DELETE FROM process_instance WHERE id = ?", id);
    }

    private void writeToDb(ProcessInstance instance) {
        int updated = jdbc.update(
            "UPDATE process_instance SET status=?, user_id=?, group_id=?, variables_json=?, active_node_ids_json=?, " +
            "parent_instance_id=?, parent_execution_id=?, completed_at=? WHERE id=?",
            instance.getStatus().name(), userIdOf(instance), groupIdOf(instance), gson.toJson(instance.getVariables()),
            gson.toJson(new ArrayList<>(instance.getActiveNodeIds())),
            instance.getParentInstanceId(),
            instance.getParentExecutionId(),
            instance.getCompletedAt() != null ? instance.getCompletedAt().toEpochMilli() : null,
            instance.getId());
        if (updated == 0) {
            jdbc.update(
                "INSERT INTO process_instance (id, definition_id, definition_version, status, " +
                "user_id, group_id, variables_json, active_node_ids_json, parent_instance_id, parent_execution_id, " +
                "created_at, completed_at) " +
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                instance.getId(), instance.getDefinitionId(), instance.getDefinitionVersion(),
                instance.getStatus().name(), userIdOf(instance), groupIdOf(instance), gson.toJson(instance.getVariables()),
                gson.toJson(new ArrayList<>(instance.getActiveNodeIds())),
                instance.getParentInstanceId(),
                instance.getParentExecutionId(),
                instance.getCreatedAt().toEpochMilli(),
                instance.getCompletedAt() != null ? instance.getCompletedAt().toEpochMilli() : null);
        }
    }

    /** Owner extracted from the {@code _userId} variable — the SQL-filterable copy of it. */
    static String userIdOf(ProcessInstance instance) {
        Object uid = instance.getVariable("_userId");
        return uid != null ? uid.toString() : null;
    }

    /** Group tag extracted from the {@code _groupId} variable (SQL-filterable copy). */
    static String groupIdOf(ProcessInstance instance) {
        Object gid = instance.getVariable(com.github.wf.engine.InternalVars.GROUP_KEY);
        return gid != null ? gid.toString() : null;
    }

    /**
     * Strict per-space visibility predicate: a selected group shows ONLY
     * instances stamped with that group; no group selected shows only the
     * caller's own un-stamped (private) instances. The old "owner OR group"
     * rule leaked the user's instances from every group into all spaces.
     */
    static String visibilityWhere(String userId, java.util.Collection<String> groupIds, StringBuilder sql,
                                  java.util.List<Object> params) {
        if (groupIds != null && !groupIds.isEmpty()) {
            String marks = String.join(",", java.util.Collections.nCopies(groupIds.size(), "?"));
            sql.append(" WHERE group_id IN (").append(marks).append(")");
            params.addAll(groupIds);
            return sql.toString();
        }
        sql.append(" WHERE user_id = ? AND (group_id IS NULL OR group_id = '')");
        params.add(userId);
        return sql.toString();
    }

    @Override
    public List<ProcessInstance> findVisiblePaginated(String userId, java.util.Collection<String> groupIds,
                                                      String definitionId, int page, int size, String status) {
        StringBuilder sql = new StringBuilder("SELECT * FROM process_instance");
        java.util.List<Object> params = new java.util.ArrayList<>();
        if (definitionId != null && !definitionId.isEmpty()) {
            sql.append(" WHERE definition_id = ?");
            params.add(definitionId);
            // Append the visibility predicate to the existing WHERE.
            StringBuilder vis = new StringBuilder();
            java.util.List<Object> visParams = new java.util.ArrayList<>();
            visibilityWhere(userId, groupIds, vis, visParams);
            sql.append(" AND").append(vis.substring(vis.indexOf("WHERE") + 5));
            params.addAll(visParams);
        } else {
            visibilityWhere(userId, groupIds, sql, params);
        }
        if (status != null && !status.isEmpty()) {
            sql.append(" AND status = ?");
            params.add(status);
        }
        sql.append(" ORDER BY created_at DESC LIMIT ? OFFSET ?");
        params.add(size);
        params.add((long) (page - 1) * size);
        return jdbc.query(sql.toString(), (rs, rowNum) -> mapInstance(rs), params.toArray());
    }

    @Override
    public long countVisible(String userId, java.util.Collection<String> groupIds,
                             String definitionId, String status) {
        StringBuilder sql = new StringBuilder("SELECT COUNT(*) FROM process_instance");
        java.util.List<Object> params = new java.util.ArrayList<>();
        if (definitionId != null && !definitionId.isEmpty()) {
            sql.append(" WHERE definition_id = ?");
            params.add(definitionId);
            StringBuilder vis = new StringBuilder();
            java.util.List<Object> visParams = new java.util.ArrayList<>();
            visibilityWhere(userId, groupIds, vis, visParams);
            sql.append(" AND").append(vis.substring(vis.indexOf("WHERE") + 5));
            params.addAll(visParams);
        } else {
            visibilityWhere(userId, groupIds, sql, params);
        }
        if (status != null && !status.isEmpty()) {
            sql.append(" AND status = ?");
            params.add(status);
        }
        Long c = jdbc.queryForObject(sql.toString(), Long.class, params.toArray());
        return c != null ? c : 0;
    }

    // ── Execution ────────────────────────

    @Override
    public void saveExecution(Execution exec) {
        executions.put(exec.getId(), exec);
        writeExecToDb(exec);
    }

    @Override
    public Execution findExecutionById(String id) {
        return executions.get(id);
    }

    @Override
    public List<Execution> findActiveExecutions(String instanceId) {
        return executions.values().stream()
                .filter(e -> e.getInstanceId().equals(instanceId) && !e.isCompleted())
                .toList();
    }

    @Override
    public List<Execution> findExecutionsByParentId(String parentExecutionId) {
        return executions.values().stream()
                .filter(e -> parentExecutionId.equals(e.getParentExecutionId()))
                .toList();
    }

    @Override
    public void updateExecution(Execution exec) {
        executions.put(exec.getId(), exec);
        writeExecToDb(exec);
    }

    private void writeExecToDb(Execution exec) {
        int updated = jdbc.update(
            "UPDATE execution SET current_node_id=?, status=?, retry_attempt=?, next_retry_at=?, retry_state=? WHERE id=?",
            exec.getCurrentNodeId(), exec.getStatus().name(), exec.getRetryAttempt(),
            exec.getNextRetryAt(), exec.getRetryState(), exec.getId());
        if (updated == 0) {
            jdbc.update(
                "INSERT INTO execution (id, instance_id, current_node_id, parent_execution_id, status, retry_attempt, next_retry_at, retry_state) " +
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                exec.getId(), exec.getInstanceId(), exec.getCurrentNodeId(), exec.getParentExecutionId(),
                exec.getStatus().name(), exec.getRetryAttempt(), exec.getNextRetryAt(), exec.getRetryState());
        }
    }

    // ── HistoricActivity ─────────────────

    @Override
    public void saveHistoricActivity(HistoricActivity activity) {
        jdbc.update(
            "INSERT INTO historic_activity (id, instance_id, node_id, node_name, node_type, executor, action, timestamp, comment) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            activity.getId(), activity.getInstanceId(), activity.getNodeId(), activity.getNodeName(),
            activity.getNodeType() != null ? activity.getNodeType().name() : null,
            activity.getExecutor(), activity.getAction(),
            activity.getTimestamp().toEpochMilli(), activity.getComment());
    }

    @Override
    public List<HistoricActivity> findHistory(String instanceId) {
        return jdbc.query(
            "SELECT * FROM historic_activity WHERE instance_id = ? ORDER BY timestamp ASC",
            (rs, rowNum) -> mapHistory(rs), instanceId);
    }

    // ── Mapping helpers ──────────────────

    private ProcessInstance mapInstance(java.sql.ResultSet rs) throws java.sql.SQLException {
        String id = rs.getString("id");
        String defId = rs.getString("definition_id");
        int defVer = rs.getInt("definition_version");
        String varsJson = rs.getString("variables_json");
        Map<String, Object> vars = new HashMap<>();
        if (varsJson != null && !varsJson.isEmpty()) {
            Map<String, Object> parsed = gson.fromJson(varsJson, new TypeToken<Map<String, Object>>() {}.getType());
            if (parsed != null) vars = parsed;
        }
        // Legacy rows can carry group_id in the column without the internal
        // variable (e.g. backfilled data). Keep the in-memory view consistent
        // so detail/history/task permission checks use the same group.
        String groupId = rs.getString("group_id");
        if (groupId != null && !groupId.isBlank() && !vars.containsKey(InternalVars.GROUP_KEY)) {
            vars.put(InternalVars.GROUP_KEY, groupId);
        }
        String parentInstId = rs.getString("parent_instance_id");
        String parentExecId = rs.getString("parent_execution_id");
        // Preserve original timestamps
        long created = rs.getLong("created_at");
        long completed = rs.getLong("completed_at");
        ProcessInstance inst = new ProcessInstance(id, defId, defVer, vars,
            parentInstId, parentExecId,
            Instant.ofEpochMilli(created),
            rs.wasNull() ? null : Instant.ofEpochMilli(completed));
        inst.setStatus(InstanceStatus.valueOf(rs.getString("status")));
        String activeJson = rs.getString("active_node_ids_json");
        if (activeJson != null && !activeJson.isEmpty()) {
            List<String> ids = gson.fromJson(activeJson, new TypeToken<List<String>>() {}.getType());
            if (ids != null) inst.setActiveNodeIds(new HashSet<>(ids));
        }
        return inst;
    }

    private Execution mapExecution(java.sql.ResultSet rs) throws java.sql.SQLException {
        String parentId = rs.getString("parent_execution_id");
        Execution exec = new Execution(rs.getString("id"), rs.getString("instance_id"),
            rs.getString("current_node_id"), rs.wasNull() ? null : parentId);
        exec.setStatus(ExecutionStatus.valueOf(rs.getString("status")));
        exec.setRetryAttempt(rs.getInt("retry_attempt"));
        exec.setNextRetryAt(rs.getLong("next_retry_at"));
        exec.setRetryState(rs.getString("retry_state"));
        return exec;
    }

    private HistoricActivity mapHistory(java.sql.ResultSet rs) throws java.sql.SQLException {
        NodeType nodeType = null;
        String nt = rs.getString("node_type");
        if (nt != null) nodeType = NodeType.valueOf(nt);
        return new HistoricActivity(
            rs.getString("id"), rs.getString("instance_id"),
            rs.getString("node_id"), rs.getString("node_name"), nodeType,
            rs.getString("executor"), rs.getString("action"),
            Instant.ofEpochMilli(rs.getLong("timestamp")), rs.getString("comment"));
    }
}
