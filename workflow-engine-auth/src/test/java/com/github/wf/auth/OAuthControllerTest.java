package com.github.wf.auth;

import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.List;

import static org.assertj.core.api.Assertions.*;

class OAuthControllerTest {

    private AuthProperties props() {
        AuthProperties p = new AuthProperties();
        p.setSecret("test-secret-for-hmac-signing-0123456789");
        p.setTokenTtl("8h");
        p.setDefaultRoles(List.of("USER"));
        p.getOauth().getGithub().setClientId("gh-client");
        p.getOauth().getGithub().setClientSecret("gh-secret");
        p.getOauth().setRedirectBase("http://localhost:3000");
        return p;
    }

    private OAuthController controller(AuthProperties p, OAuthLoginService oauth) {
        InMemoryUserStore store = new InMemoryUserStore(p);
        AuthService auth = new AuthService(store, new TokenService(p), p);
        return new OAuthController(oauth, auth, p);
    }

    private OAuthController controller(AuthProperties p) {
        return controller(p, new StubOAuth(p));
    }

    @SuppressWarnings("unchecked")
    @Test
    void providersEndpointListsOnlyConfiguredProviders() {
        AuthProperties p = props();
        assertThat(controller(p).providers().get("providers")).isEqualTo(List.of("github"));

        p.getOauth().getGoogle().setClientId("gid");
        p.getOauth().getGoogle().setClientSecret("gsecret");
        assertThat((List<String>) controller(p).providers().get("providers"))
                .containsExactly("github", "google");
    }

    @Test
    void authorizeSetsStateCookieAndRedirectsToProvider() {
        MockHttpServletResponse resp = new MockHttpServletResponse();
        ResponseEntity<Void> result = controller(props()).authorize("github", resp);

        assertThat(result.getStatusCode().value()).isEqualTo(302);
        assertThat(result.getHeaders().getLocation().toString())
                .startsWith("https://github.com/login/oauth/authorize?")
                .contains("client_id=gh-client")
                .contains("state=");
        assertThat(resp.getHeaders("Set-Cookie")).anySatisfy(h ->
                assertThat(h).contains("wf_oauth_state=").contains("HttpOnly").contains("SameSite=Lax"));
    }

    @Test
    void callbackRejectsMissingOrMismatchedState() {
        MockHttpServletRequest noCookie = new MockHttpServletRequest();
        ResponseEntity<Void> r1 = controller(props()).callback("github", "abc", "state", noCookie,
                new MockHttpServletResponse());
        assertThat(r1.getHeaders().getLocation().toString())
                .isEqualTo("http://localhost:3000/?oauth=error&reason=invalid_state");

        MockHttpServletRequest mismatch = new MockHttpServletRequest();
        mismatch.setCookies(new Cookie("wf_oauth_state", "expected"));
        ResponseEntity<Void> r2 = controller(props()).callback("github", "abc", "wrong", mismatch,
                new MockHttpServletResponse());
        assertThat(r2.getHeaders().getLocation().toString()).contains("reason=invalid_state");
    }

    @Test
    void successfulCallbackSetsSessionCookieAndRedirectsHome() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setCookies(new Cookie("wf_oauth_state", "expected"));
        MockHttpServletResponse resp = new MockHttpServletResponse();

        ResponseEntity<Void> result = controller(props()).callback("github", "abc", "expected", req, resp);

        assertThat(result.getHeaders().getLocation().toString()).isEqualTo("http://localhost:3000/");
        assertThat(resp.getHeaders("Set-Cookie")).anySatisfy(h ->
                assertThat(h).contains("wf_session=").contains("HttpOnly").contains("Path=/"));
        // State cookie is single-use and cleared on the same response.
        assertThat(resp.getHeaders("Set-Cookie")).anySatisfy(h ->
                assertThat(h).contains("wf_oauth_state=").contains("Max-Age=0"));
    }

    @Test
    void callbackErrorReasonIsWhitelisted() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setCookies(new Cookie("wf_oauth_state", "expected"));
        AuthProperties hostileProps = props();
        OAuthController hostile = controller(hostileProps, new StubOAuth(hostileProps) {
            @Override
            public OAuthProfile exchange(String provider, String code, String callbackUrl) {
                throw new OAuthLoginException("<script>alert(1)</script>");
            }
        });
        ResponseEntity<Void> result = hostile.callback("github", "abc", "expected", req,
                new MockHttpServletResponse());
        assertThat(result.getHeaders().getLocation().toString())
                .isEqualTo("http://localhost:3000/?oauth=error&reason=exchange_failed");
    }

    /** Fixed profile/user so the controller test never touches the network. */
    private static class StubOAuth extends OAuthLoginService {
        StubOAuth(AuthProperties props) { super(new InMemoryUserStore(props), props); }

        @Override
        public OAuthProfile exchange(String provider, String code, String callbackUrl) {
            return new OAuthProfile("github", "999", "octocat", "Octocat", "octo@example.com");
        }

        @Override
        public AuthUser resolveUser(OAuthProfile profile) {
            return new AuthUser("gh_999", "Octocat", "octo@example.com", List.of("USER"), true);
        }
    }
}
