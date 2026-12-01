package com.github.wf.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.List;

/**
 * Configuration for the auth module.
 *
 * <p>Bootstrap users are seeded on startup from {@code auth.users[*]}. Passwords
 * may be supplied in plain text (convenient for local dev) — they are BCrypt-hashed
 * in memory on load and the plain value is never retained. For production supply
 * a pre-hashed BCrypt value via {@code passwordHash} instead (see docs/auth.md).
 */
@ConfigurationProperties(prefix = "auth")
public class AuthProperties {

    /** HMAC signing secret. MUST be overridden in production. */
    private String secret = "wf-dev-only-secret-change-me-please-32b";

    /** Token validity, e.g. 8h, 30m, 7d. */
    private String tokenTtl = "8h";

    /** Cookie name holding the session token. */
    private String cookieName = "wf_session";

    /** Set the Secure flag on the session cookie (enable behind HTTPS). */
    private boolean cookieSecure = false;

    /**
     * Allow the legacy {@code X-User-Id} header as an authentication mechanism.
     * OFF by default: a bare header is not proof of identity. Service callers
     * (MCP, E2E) must opt in explicitly via {@code auth.header-compat-enabled=true}.
     */
    private boolean headerCompatEnabled = false;

    /** Whether login is required at all. Disable only for fully trusted local dev. */
    private boolean enabled = true;

    /** Allow public self-registration at POST /api/auth/register. */
    private boolean registrationEnabled = true;

    /** Roles granted to self-registered accounts (never ADMIN by default). */
    private List<String> defaultRoles = new ArrayList<>(List.of("USER"));

    /** Minimum password length enforced on registration. */
    private int minPasswordLength = 6;

    /** Third-party OAuth login (authorization-code flow). Providers with a blank client-id stay disabled. */
    private OAuth oauth = new OAuth();

    public static class OAuth {
        /** Base URL the browser uses to reach this deployment, e.g. http://localhost:3000.
         *  Used to build the OAuth redirect URI and the post-login redirect. Never
         *  taken from request input (open-redirect safety). */
        private String redirectBase = "http://localhost:3000";
        private OAuthProvider github = new OAuthProvider();
        private OAuthProvider google = new OAuthProvider();

        public String getRedirectBase() { return redirectBase; }
        public void setRedirectBase(String redirectBase) { this.redirectBase = redirectBase; }
        public OAuthProvider getGithub() { return github; }
        public void setGithub(OAuthProvider github) { this.github = github; }
        public OAuthProvider getGoogle() { return google; }
        public void setGoogle(OAuthProvider google) { this.google = google; }
    }

    public static class OAuthProvider {
        private String clientId = "";
        private String clientSecret = "";
        private List<String> scopes = new ArrayList<>();
        /* Optional endpoint overrides — point these at a local mock provider to
         * exercise the whole flow offline. Blank = use the built-in real endpoint.
         * authorizeUrl is opened by the BROWSER; token/userInfo/email are called
         * by the SERVER (use host.docker.internal when the app runs in Docker). */
        private String authorizeUrl = "";
        private String tokenUrl = "";
        private String userInfoUrl = "";
        private String emailUrl = "";

        /** A provider is usable only when both credentials are configured. */
        public boolean enabled() {
            return clientId != null && !clientId.isBlank()
                    && clientSecret != null && !clientSecret.isBlank();
        }

        private static String pick(String override, String fallback) {
            return override != null && !override.isBlank() ? override : fallback;
        }

        public String authorizeUrl(String fallback) { return pick(authorizeUrl, fallback); }
        public String tokenUrl(String fallback) { return pick(tokenUrl, fallback); }
        public String userInfoUrl(String fallback) { return pick(userInfoUrl, fallback); }
        public String emailUrl(String fallback) { return pick(emailUrl, fallback); }

        public String getClientId() { return clientId; }
        public void setClientId(String clientId) { this.clientId = clientId; }
        public String getClientSecret() { return clientSecret; }
        public void setClientSecret(String clientSecret) { this.clientSecret = clientSecret; }
        public List<String> getScopes() { return scopes; }
        public void setScopes(List<String> scopes) { this.scopes = scopes; }
        public String getAuthorizeUrl() { return authorizeUrl; }
        public void setAuthorizeUrl(String authorizeUrl) { this.authorizeUrl = authorizeUrl; }
        public String getTokenUrl() { return tokenUrl; }
        public void setTokenUrl(String tokenUrl) { this.tokenUrl = tokenUrl; }
        public String getUserInfoUrl() { return userInfoUrl; }
        public void setUserInfoUrl(String userInfoUrl) { this.userInfoUrl = userInfoUrl; }
        public String getEmailUrl() { return emailUrl; }
        public void setEmailUrl(String emailUrl) { this.emailUrl = emailUrl; }
    }

    private List<User> users = new ArrayList<>();

    public static class User {
        private String username;
        private String password;
        private String passwordHash;
        private String displayName;
        private String email;
        private List<String> roles = new ArrayList<>();
        /** Data-sharing groups this bootstrap user belongs to. */
        private List<String> groups = new ArrayList<>();
        /** Groups this bootstrap user administers (may terminate/recover shared instances). */
        private List<String> adminGroups = new ArrayList<>();
        private boolean enabled = true;

        public String getUsername() { return username; }
        public void setUsername(String username) { this.username = username; }
        public String getPassword() { return password; }
        public void setPassword(String password) { this.password = password; }
        public String getPasswordHash() { return passwordHash; }
        public void setPasswordHash(String passwordHash) { this.passwordHash = passwordHash; }
        public String getDisplayName() { return displayName; }
        public void setDisplayName(String displayName) { this.displayName = displayName; }
        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }
        public List<String> getRoles() { return roles; }
        public void setRoles(List<String> roles) { this.roles = roles; }
        public List<String> getGroups() { return groups; }
        public void setGroups(List<String> groups) { this.groups = groups; }
        public List<String> getAdminGroups() { return adminGroups; }
        public void setAdminGroups(List<String> adminGroups) { this.adminGroups = adminGroups; }
        public boolean isEnabled() { return enabled; }
        public void setEnabled(boolean enabled) { this.enabled = enabled; }
    }

    public String getSecret() { return secret; }
    public void setSecret(String secret) { this.secret = secret; }
    public String getTokenTtl() { return tokenTtl; }
    public void setTokenTtl(String tokenTtl) { this.tokenTtl = tokenTtl; }
    public String getCookieName() { return cookieName; }
    public void setCookieName(String cookieName) { this.cookieName = cookieName; }
    public boolean isCookieSecure() { return cookieSecure; }
    public void setCookieSecure(boolean cookieSecure) { this.cookieSecure = cookieSecure; }
    public boolean isHeaderCompatEnabled() { return headerCompatEnabled; }
    public void setHeaderCompatEnabled(boolean headerCompatEnabled) { this.headerCompatEnabled = headerCompatEnabled; }
    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean enabled) { this.enabled = enabled; }
    public boolean isRegistrationEnabled() { return registrationEnabled; }
    public void setRegistrationEnabled(boolean registrationEnabled) { this.registrationEnabled = registrationEnabled; }
    public List<String> getDefaultRoles() { return defaultRoles; }
    public void setDefaultRoles(List<String> defaultRoles) { this.defaultRoles = defaultRoles; }
    public int getMinPasswordLength() { return minPasswordLength; }
    public void setMinPasswordLength(int minPasswordLength) { this.minPasswordLength = minPasswordLength; }
    public OAuth getOauth() { return oauth; }
    public void setOauth(OAuth oauth) { this.oauth = oauth; }
    public List<User> getUsers() { return users; }
    public void setUsers(List<User> users) { this.users = users; }
}
