package com.github.wf.server.controller;

import com.github.wf.auth.GroupException;
import com.github.wf.auth.UserStore;
import com.github.wf.memory.DraftRepository;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/drafts")
@CrossOrigin(origins = "*")
@Tag(name = "Drafts", description = "Workflow draft management — create, edit, copy, and import draft definitions before deployment")
public class DraftController {

    private final DraftRepository repo;
    private final UserStore users;

    public DraftController(DraftRepository repo, UserStore users) {
        this.repo = repo;
        this.users = users;
    }

    @ExceptionHandler(GroupException.class)
    public ResponseEntity<Map<String, String>> groupError(GroupException e) {
        return ResponseEntity.status(e.status()).body(Map.of("error", e.getMessage()));
    }

    /** Share the draft into a group the caller belongs to. Copy is the only
     *  mode for now; the wire format keeps a mode field for future move/link. */
    @PostMapping("/{id}/share")
    @Operation(summary = "Share a draft to a group",
            description = "Copy this draft into one of the caller's groups, leaving the original untouched")
    public Map<String, Object> share(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @Parameter(description = "Source draft ID") @PathVariable("id") String id,
            @RequestBody Map<String, Object> body) {
        var source = repo.findVisibleById(userId, com.github.wf.server.web.GroupScope.groups(request), id);
        if (source == null) throw new com.github.wf.server.web.NotFoundException("Not found: " + id);
        Object targetValue = body.get("groupId");
        String target = targetValue == null ? null : targetValue.toString().trim();
        if (target == null || target.isEmpty()) throw GroupException.badRequest("请选择要分享到的群");
        String mode = String.valueOf(body.getOrDefault("mode", "copy"));
        if (!"copy".equals(mode)) throw GroupException.badRequest("暂不支持的分享方式: " + mode);
        var stored = users.findByUsername(userId);
        // Registered principals: membership comes from the store (clients cannot
        // spoof it). Compat callers without a stored account declare their own
        // groups via X-Group-Ids, as everywhere else in compat mode.
        boolean member = stored.isPresent()
                ? (stored.get().user().getGroups() != null && stored.get().user().getGroups().contains(target))
                : com.github.wf.server.web.GroupScope.groups(request).contains(target);
        if (!member) throw GroupException.forbidden("你不是该群成员，无法分享到该群");
        // The draft's own group (in-memory stores) or the space it was read from
        // (JDBC drafts do not expose _groupId) — sharing there is always a no-op.
        if (target.equals(source.get("_groupId"))
                || target.equals(com.github.wf.server.web.GroupScope.currentGroup(request))) {
            throw GroupException.conflict("草稿已在该群中，无需重复分享");
        }
        String base = String.valueOf(source.get("name"));
        String name = base + " (Shared)";
        int n = 2;
        while (repo.nameExists(userId, name, null)) name = base + " (Shared " + n++ + ")";
        return repo.copy(userId, target, id, name);
    }

    private void validateName(String userId, String name, String excludeId) {
        if (name == null || name.isBlank()) throw new IllegalArgumentException("草稿名称不能为空");
        if (repo.nameExists(userId, name, excludeId)) throw new IllegalArgumentException("草稿名称已存在: " + name);
    }

    @GetMapping
    @Operation(summary = "List drafts", description = "Return a paginated list of drafts belonging to the current user")
    @ApiResponse(responseCode = "200", description = "Paginated draft list",
            content = @Content(schema = @Schema(implementation = Map.class)))
    public Map<String, Object> list(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @Parameter(description = "Page number (1-based)") @RequestParam(value = "page", defaultValue = "1") int page,
            @Parameter(description = "Page size") @RequestParam(value = "size", defaultValue = "100") int size) {
        Map<String, Object> result = new LinkedHashMap<>();
        var groups = com.github.wf.server.web.GroupScope.groups(request);
        result.put("items", repo.listVisiblePaginated(userId, groups, page, size));
        result.put("page", page);
        result.put("size", size);
        result.put("total", repo.countVisible(userId, groups));
        return result;
    }

    @GetMapping("/{id}")
    @Operation(summary = "Get a draft", description = "Retrieve a single draft by ID")
    @ApiResponse(responseCode = "200", description = "Draft details",
            content = @Content(schema = @Schema(implementation = Map.class)))
    @ApiResponse(responseCode = "404", description = "Draft not found")
    public Map<String, Object> get(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @Parameter(description = "Draft ID") @PathVariable("id") String id) {
        var d = repo.findVisibleById(userId, com.github.wf.server.web.GroupScope.groups(request), id);
        if (d == null) throw new com.github.wf.server.web.NotFoundException("Not found: " + id);
        return d;
    }

    @PostMapping
    @Operation(summary = "Create a draft", description = "Create a new empty draft with a given name")
    @ApiResponse(responseCode = "200", description = "Created draft",
            content = @Content(schema = @Schema(implementation = Map.class)))
    @ApiResponse(responseCode = "400", description = "Name is blank or already exists")
    public Map<String, Object> create(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @RequestBody Map<String, Object> body) {
        String name = (String) body.getOrDefault("name", "Untitled");
        validateName(userId, name, null);
        return repo.create(userId, com.github.wf.server.web.GroupScope.currentGroup(request), name);
    }

    @PutMapping("/{id}")
    @Operation(summary = "Update a draft", description = "Update draft name, nodes, edges, or version")
    @ApiResponse(responseCode = "200", description = "Updated draft",
            content = @Content(schema = @Schema(implementation = Map.class)))
    @ApiResponse(responseCode = "404", description = "Draft not found")
    @ApiResponse(responseCode = "400", description = "Name conflict or invalid data")
    public Map<String, Object> update(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @Parameter(description = "Draft ID") @PathVariable("id") String id,
            @RequestBody Map<String, Object> body) {
        var groups = com.github.wf.server.web.GroupScope.groups(request);
        var d = repo.findVisibleById(userId, groups, id);
        if (d == null) throw new com.github.wf.server.web.NotFoundException("Not found: " + id);
        if (body.containsKey("name")) {
            String name = (String) body.get("name");
            validateName(userId, name, id);
            repo.updateName(userId, groups, id, name);
            d.put("name", name);
        }
        if (body.containsKey("nodes")) { repo.updateNodesById(id, body.get("nodes")); d.put("nodes", body.get("nodes")); }
        if (body.containsKey("edges")) { repo.updateEdgesById(id, body.get("edges")); d.put("edges", body.get("edges")); }
        if (body.containsKey("version")) { repo.updateVersionById(id, (int) body.get("version")); d.put("version", body.get("version")); }
        return d;
    }

    @DeleteMapping("/{id}")
    @Operation(summary = "Delete a draft", description = "Permanently delete a draft by ID")
    @ApiResponse(responseCode = "200", description = "Draft deleted")
    @ApiResponse(responseCode = "404", description = "Draft not found")
    public void delete(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @Parameter(description = "Draft ID") @PathVariable("id") String id) {
        repo.deleteVisible(userId, com.github.wf.server.web.GroupScope.groups(request), id);
    }

    @PostMapping("/{id}/copy")
    @Operation(summary = "Copy a draft", description = "Create a copy of an existing draft with an auto-generated name")
    @ApiResponse(responseCode = "200", description = "Copied draft",
            content = @Content(schema = @Schema(implementation = Map.class)))
    @ApiResponse(responseCode = "404", description = "Source draft not found")
    public Map<String, Object> copy(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @Parameter(description = "Source draft ID") @PathVariable("id") String id) {
        var original = repo.findVisibleById(userId, com.github.wf.server.web.GroupScope.groups(request), id);
        if (original == null) throw new com.github.wf.server.web.NotFoundException("Not found: " + id);
        String name = original.get("name") + " (Copy)";
        int n = 2;
        while (repo.nameExists(userId, name, null)) name = original.get("name") + " (Copy " + n++ + ")";
        // The copy joins the caller's current sharing scope, like a plain create.
        return repo.copy(userId, com.github.wf.server.web.GroupScope.currentGroup(request), id, name);
    }

    @PostMapping("/import")
    @Operation(summary = "Import a draft", description = "Import a draft from nodes and edges data (e.g. from a YAML export)")
    @ApiResponse(responseCode = "200", description = "Imported draft",
            content = @Content(schema = @Schema(implementation = Map.class)))
    public Map<String, Object> importYaml(
            @Parameter(description = "User ID for multi-tenant isolation", required = true)
            @RequestHeader("X-User-Id") String userId,
            jakarta.servlet.http.HttpServletRequest request,
            @RequestBody Map<String, Object> body) {
        String name = (String) body.getOrDefault("name", "Imported");
        String finalName = name;
        int n = 2;
        while (repo.nameExists(userId, finalName, null)) finalName = name + " (" + n++ + ")";
        return repo.importDraft(userId, com.github.wf.server.web.GroupScope.currentGroup(request), finalName,
            (List<?>) body.getOrDefault("nodes", List.of()),
            (List<?>) body.getOrDefault("edges", List.of()));
    }
}
