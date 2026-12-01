package com.github.wf.auth;

import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Third-party OAuth login built on the authorization-code flow, using only the
 * JDK HttpClient (no Spring Security chain, no extra dependencies).
 *
 * <p>Identity mapping: a provider subject becomes a stable local username
 * ({@code gh_&lt;id&gt;} / {@code gg_&lt;sub&gt;}). On first login we also look for
 * an existing account with the same email and bind to it instead of creating a
 * duplicate identity. OAuth-only accounts get a random password hash, so they
 * can never be authenticated with username/password — only through the provider.
 */
public class OAuthLoginService {

    public static final String GITHUB = "github";
    public static final String GOOGLE = "google";

    private static final String GITHUB_AUTHORIZE = "https://github.com/login/oauth/authorize";
    private static final String GITHUB_TOKEN = "https://github.com/login/oauth/access_token";
    private static final String GITHUB_USER = "https://api.github.com/user";
    private static final String GITHUB_EMAILS = "https://api.github.com/user/emails";
    private static final String GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
    private static final String GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
    private static final String GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo";

    /** Normalized provider profile — everything we need to resolve a local account. */
    public record OAuthProfile(String provider, String subject, String login,
                               String displayName, String email) {}

    private final UserStore store;
    private final AuthProperties props;
    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    public OAuthLoginService(UserStore store, AuthProperties props) {
        this.store = store;
        this.props = props;
    }

    /** Providers configured with both client-id and client-secret, in stable order. */
    public List<String> enabledProviders() {
        List<String> out = new ArrayList<>();
        AuthProperties.OAuth cfg = props.getOauth();
        if (cfg == null) return out;
        if (cfg.getGithub() != null && cfg.getGithub().enabled()) out.add(GITHUB);
        if (cfg.getGoogle() != null && cfg.getGoogle().enabled()) out.add(GOOGLE);
        return out;
    }

    public boolean isEnabled(String provider) {
        return enabledProviders().contains(provider);
    }

    private AuthProperties.OAuthProvider providerConfig(String provider) {
        AuthProperties.OAuth cfg = props.getOauth();
        if (cfg == null) return null;
        if (GITHUB.equals(provider)) return cfg.getGithub();
        if (GOOGLE.equals(provider)) return cfg.getGoogle();
        return null;
    }

    /** Build the provider's authorization URL. The caller supplies a single-use state. */
    public String authorizeUrl(String provider, String state, String callbackUrl) {
        AuthProperties.OAuthProvider cfg = providerConfig(provider);
        if (cfg == null || !cfg.enabled()) throw new OAuthLoginException("provider_disabled");

        Map<String, String> q = new LinkedHashMap<>();
        q.put("client_id", cfg.getClientId());
        q.put("redirect_uri", callbackUrl);
        q.put("state", state);
        if (GITHUB.equals(provider)) {
            q.put("response_type", "code");
            q.put("scope", String.join(" ", scopes(cfg, List.of("read:user", "user:email"))));
            q.put("allow_signup", "true");
            return cfg.authorizeUrl(GITHUB_AUTHORIZE) + "?" + query(q);
        }
        q.put("response_type", "code");
        q.put("scope", String.join(" ", scopes(cfg, List.of("openid", "email", "profile"))));
        q.put("prompt", "select_account");
        q.put("access_type", "offline");
        return cfg.authorizeUrl(GOOGLE_AUTHORIZE) + "?" + query(q);
    }

    private static List<String> scopes(AuthProperties.OAuthProvider cfg, List<String> defaults) {
        return cfg.getScopes() == null || cfg.getScopes().isEmpty() ? defaults : cfg.getScopes();
    }

    /** Exchange the authorization code and fetch the normalized profile. */
    public OAuthProfile exchange(String provider, String code, String callbackUrl) {
        AuthProperties.OAuthProvider cfg = providerConfig(provider);
        if (cfg == null || !cfg.enabled()) throw new OAuthLoginException("provider_disabled");
        if (code == null || code.isBlank()) throw new OAuthLoginException("invalid_state");

        Map<String, String> form = new LinkedHashMap<>();
        form.put("code", code);
        form.put("client_id", cfg.getClientId());
        form.put("client_secret", cfg.getClientSecret());
        form.put("redirect_uri", callbackUrl);
        if (GITHUB.equals(provider)) {
            String body = httpPostForm(cfg.tokenUrl(GITHUB_TOKEN), form, Map.of("Accept", "application/json"));
            String token = string(json(body), "access_token");
            if (token == null || token.isBlank()) throw new OAuthLoginException("exchange_failed");

            Map<String, Object> user = json(httpGetJson(cfg.userInfoUrl(GITHUB_USER),
                    Map.of("Authorization", "Bearer " + token,
                            "Accept", "application/vnd.github+json",
                            "User-Agent", "workflow-engine-auth")));
            String subject = str(user.get("id"));
            if (subject == null) throw new OAuthLoginException("exchange_failed");
            String email = str(user.get("email"));
            if (email == null || email.isBlank()) {
                // GitHub hides the primary email unless user:email was granted.
                try {
                    String emailsJson = httpGetJson(cfg.emailUrl(GITHUB_EMAILS),
                            Map.of("Authorization", "Bearer " + token,
                                    "Accept", "application/vnd.github+json",
                                    "User-Agent", "workflow-engine-auth"));
                    for (Object o : jsonArray(emailsJson)) {
                        Map<?, ?> e = (Map<?, ?>) o;
                        if (Boolean.TRUE.equals(e.get("primary")) && Boolean.TRUE.equals(e.get("verified"))) {
                            email = str(e.get("email"));
                            break;
                        }
                    }
                } catch (Exception ignored) {
                    // Email is optional — the account is still usable via OAuth.
                }
            }
            return new OAuthProfile(GITHUB, subject, str(user.get("login")),
                    str(user.get("name")), email);
        }

        form.put("grant_type", "authorization_code");
        String body = httpPostForm(cfg.tokenUrl(GOOGLE_TOKEN), form, Map.of());
        String token = string(json(body), "access_token");
        if (token == null || token.isBlank()) throw new OAuthLoginException("exchange_failed");
        Map<String, Object> info = json(httpGetJson(cfg.userInfoUrl(GOOGLE_USERINFO),
                Map.of("Authorization", "Bearer " + token)));
        String subject = str(info.get("sub"));
        if (subject == null) throw new OAuthLoginException("exchange_failed");
        return new OAuthProfile(GOOGLE, subject, str(info.get("email")),
                str(info.get("name")), str(info.get("email")));
    }

    /** Resolve (or create) the local account for a provider profile. */
    public AuthUser resolveUser(OAuthProfile profile) {
        String username = usernameFor(profile);
        Optional<UserStore.StoredUser> byName = store.findByUsername(username);
        if (byName.isPresent()) return enabledOrThrow(byName.get().user());

        // Bind a first-time provider login to an existing account with the same email.
        if (profile.email() != null && !profile.email().isBlank()) {
            Optional<UserStore.StoredUser> byEmail = store.findByEmail(profile.email());
            if (byEmail.isPresent()) return enabledOrThrow(byEmail.get().user());
        }

        String display = profile.displayName() != null && !profile.displayName().isBlank()
                ? profile.displayName()
                : (profile.login() != null && !profile.login().isBlank() ? profile.login() : username);
        AuthUser created = new AuthUser(username, display, profile.email(),
                props.getDefaultRoles(), List.of(), List.of(), true);
        // Random password: the account is OAuth-only and cannot be password-logged-in.
        if (!store.create(created, UUID.randomUUID().toString())) {
            throw new OAuthLoginException("account_conflict");
        }
        return created;
    }

    private static AuthUser enabledOrThrow(AuthUser user) {
        if (!user.isEnabled()) throw new OAuthLoginException("account_disabled");
        return user;
    }

    /** Stable, schema-safe local username from a provider subject. */
    static String usernameFor(OAuthProfile profile) {
        String prefix = GITHUB.equals(profile.provider()) ? "gh_" : "gg_";
        String raw = (prefix + profile.subject()).toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9_.-]", "");
        if (raw.length() < 3) raw = "oauth_" + raw;
        return raw.length() > 32 ? raw.substring(0, 32) : raw;
    }

    // ── HTTP seams (overridable in tests) ────────────────────────────────

    protected String httpPostForm(String url, Map<String, String> form, Map<String, String> headers) {
        String body = form.entrySet().stream()
                .map(e -> enc(e.getKey()) + "=" + enc(e.getValue()))
                .collect(Collectors.joining("&"));
        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        headers.forEach(req::header);
        return send(req.build());
    }

    protected String httpGetJson(String url, Map<String, String> headers) {
        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(15))
                .GET();
        headers.forEach(req::header);
        return send(req.build());
    }

    private String send(HttpRequest request) {
        try {
            HttpResponse<String> resp = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                throw new OAuthLoginException("exchange_failed");
            }
            return resp.body();
        } catch (IOException e) {
            throw new OAuthLoginException("exchange_failed");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new OAuthLoginException("exchange_failed");
        }
    }

    // ── JSON helpers ─────────────────────────────────────────────────────

    @SuppressWarnings("unchecked")
    private Map<String, Object> json(String body) {
        try {
            return mapper.readValue(body, Map.class);
        } catch (Exception e) {
            throw new OAuthLoginException("exchange_failed");
        }
    }

    @SuppressWarnings("unchecked")
    private List<?> jsonArray(String body) {
        try {
            return mapper.readValue(body, List.class);
        } catch (Exception e) {
            throw new OAuthLoginException("exchange_failed");
        }
    }

    private static String string(Map<String, Object> map, String key) {
        Object v = map.get(key);
        return v == null ? null : String.valueOf(v);
    }

    private static String str(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }

    private static String query(Map<String, String> params) {
        return params.entrySet().stream()
                .map(e -> enc(e.getKey()) + "=" + enc(e.getValue()))
                .collect(Collectors.joining("&"));
    }

    /** Stable reason codes surfaced to the browser as {@code ?oauth=error&reason=...}. */
    public static class OAuthLoginException extends RuntimeException {
        private final String reason;

        public OAuthLoginException(String reason) {
            super(reason);
            this.reason = reason;
        }

        public String getReason() { return reason; }
    }
}
