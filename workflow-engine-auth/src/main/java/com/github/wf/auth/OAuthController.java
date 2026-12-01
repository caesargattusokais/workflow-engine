package com.github.wf.auth;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Public OAuth endpoints, mounted at /api/auth/oauth by the app.
 *
 * <p>Flow: browser hits {@code /{provider}} → we set a short-lived state cookie
 * and redirect to the provider → provider calls {@code /{provider}/callback} →
 * we verify state, exchange the code, sign in (creating/binding the local
 * account) and redirect home with the regular session cookie set. The SPA then
 * bootstraps via its existing {@code /api/auth/me} call — no frontend session
 * plumbing changes needed.
 */
@RestController
@RequestMapping("/api/auth/oauth")
public class OAuthController {

    static final String STATE_COOKIE = "wf_oauth_state";
    private static final int STATE_MAX_AGE_SECONDS = 300;
    private static final Set<String> ALLOWED_REASONS = Set.of(
            "invalid_state", "provider_disabled", "exchange_failed",
            "account_conflict", "account_disabled");

    private final OAuthLoginService oauth;
    private final AuthService authService;
    private final AuthProperties props;

    public OAuthController(OAuthLoginService oauth, AuthService authService, AuthProperties props) {
        this.oauth = oauth;
        this.authService = authService;
        this.props = props;
    }

    /** Which buttons the login page should show (empty when nothing is configured). */
    @GetMapping("/providers")
    public Map<String, Object> providers() {
        return Map.of("providers", oauth.enabledProviders());
    }

    /** Step 1: redirect the browser to the provider with a single-use CSRF state. */
    @GetMapping("/{provider}")
    public ResponseEntity<Void> authorize(@PathVariable("provider") String provider,
                                          HttpServletResponse response) {
        if (!oauth.isEnabled(provider)) return redirect(errorUrl("provider_disabled"));
        String state = UUID.randomUUID().toString();
        response.addHeader(HttpHeaders.SET_COOKIE, stateCookie(state).toString());
        return redirect(oauth.authorizeUrl(provider, state, callbackUrl(provider)));
    }

    /** Step 2: verify state, exchange code, sign in, then redirect back to the SPA. */
    @GetMapping("/{provider}/callback")
    public ResponseEntity<Void> callback(@PathVariable("provider") String provider,
                                         @RequestParam(value = "code", required = false) String code,
                                         @RequestParam(value = "state", required = false) String state,
                                         HttpServletRequest request,
                                         HttpServletResponse response) {
        String expected = cookieValue(request, STATE_COOKIE);
        if (expected == null || state == null || !constantTimeEquals(expected, state)) {
            return redirect(errorUrl("invalid_state"));
        }
        // State is single-use: clear it before anything else happens.
        response.addHeader(HttpHeaders.SET_COOKIE, clearStateCookie().toString());
        if (!oauth.isEnabled(provider)) return redirect(errorUrl("provider_disabled"));

        try {
            OAuthLoginService.OAuthProfile profile = oauth.exchange(provider, code, callbackUrl(provider));
            AuthUser user = oauth.resolveUser(profile);
            String token = authService.issueToken(user);
            response.addHeader(HttpHeaders.SET_COOKIE, buildSessionCookie(token).toString());
            return redirect(redirectBase() + "/");
        } catch (OAuthLoginService.OAuthLoginException e) {
            String reason = e.getReason();
            return redirect(errorUrl(ALLOWED_REASONS.contains(reason) ? reason : "exchange_failed"));
        }
    }

    // ── Cookie / URL helpers ─────────────────────────────────────────────

    private ResponseCookie stateCookie(String value) {
        return ResponseCookie.from(STATE_COOKIE, value)
                .httpOnly(true).secure(props.isCookieSecure()).sameSite("Lax")
                .path("/api/auth/oauth").maxAge(STATE_MAX_AGE_SECONDS).build();
    }

    private ResponseCookie clearStateCookie() {
        return ResponseCookie.from(STATE_COOKIE, "").httpOnly(true)
                .secure(props.isCookieSecure()).sameSite("Lax")
                .path("/api/auth/oauth").maxAge(0).build();
    }

    private ResponseCookie buildSessionCookie(String token) {
        long maxAge = authService.getTokenService().getTtlMillis() / 1000;
        return ResponseCookie.from(props.getCookieName(), token)
                .httpOnly(true).secure(props.isCookieSecure()).sameSite("Lax")
                .path("/").maxAge(maxAge).build();
    }

    /** Only a validated, configured base URL is ever used for redirects. */
    private String redirectBase() {
        String base = props.getOauth() == null ? null : props.getOauth().getRedirectBase();
        if (base == null || base.isBlank()) return "http://localhost:3000";
        base = base.trim();
        if (!base.startsWith("http://") && !base.startsWith("https://")) return "http://localhost:3000";
        if (base.contains("\r") || base.contains("\n") || base.contains(" ")) return "http://localhost:3000";
        return base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
    }

    private String callbackUrl(String provider) {
        return redirectBase() + "/api/auth/oauth/" + provider + "/callback";
    }

    private String errorUrl(String reason) {
        return redirectBase() + "/?oauth=error&reason="
                + URLEncoder.encode(reason, StandardCharsets.UTF_8);
    }

    private static ResponseEntity<Void> redirect(String url) {
        return ResponseEntity.status(302).header(HttpHeaders.LOCATION, url).build();
    }

    private static boolean constantTimeEquals(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }

    private static String cookieValue(HttpServletRequest request, String name) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return null;
        for (Cookie c : cookies) if (name.equals(c.getName())) return c.getValue();
        return null;
    }
}
