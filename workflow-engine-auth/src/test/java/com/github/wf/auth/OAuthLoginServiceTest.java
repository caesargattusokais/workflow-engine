package com.github.wf.auth;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.*;

class OAuthLoginServiceTest {

    private AuthProperties props() {
        AuthProperties p = new AuthProperties();
        p.setSecret("test-secret-for-hmac-signing-0123456789");
        p.setTokenTtl("8h");
        p.setDefaultRoles(List.of("USER"));
        return p;
    }

    private AuthProperties configured() {
        AuthProperties p = props();
        AuthProperties.OAuthProvider gh = new AuthProperties.OAuthProvider();
        gh.setClientId("gh-client");
        gh.setClientSecret("gh-secret");
        p.getOauth().setGithub(gh);
        return p;
    }

    @Test
    void providersAreHiddenUntilCredentialsAreConfigured() {
        AuthProperties p = props();
        OAuthLoginService svc = new OAuthLoginService(new InMemoryUserStore(p), p);
        assertThat(svc.enabledProviders()).isEmpty();

        p.getOauth().getGithub().setClientId("id");
        p.getOauth().getGithub().setClientSecret("secret");
        p.getOauth().getGoogle().setClientId("gid");
        p.getOauth().getGoogle().setClientSecret("gsecret");
        assertThat(svc.enabledProviders()).containsExactly("github", "google");
    }

    @Test
    void authorizeUrlCarriesClientIdCallbackStateAndScope() {
        OAuthLoginService svc = new OAuthLoginService(new InMemoryUserStore(configured()), configured());
        String url = svc.authorizeUrl("github", "state-123", "http://localhost:3000/api/auth/oauth/github/callback");
        assertThat(url).startsWith("https://github.com/login/oauth/authorize?");
        assertThat(url).contains("client_id=gh-client")
                .contains("state=state-123")
                .contains("redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Foauth%2Fgithub%2Fcallback")
                .contains("scope=read%3Auser+user%3Aemail");
    }

    @Test
    void resolveUserCreatesStableOAuthOnlyAccountAndReusesIt() {
        AuthProperties p = configured();
        InMemoryUserStore store = new InMemoryUserStore(p);
        OAuthLoginService svc = new OAuthLoginService(store, p);
        OAuthLoginService.OAuthProfile profile =
                new OAuthLoginService.OAuthProfile("github", "12345", "octocat", "The Octocat", "octo@example.com");

        AuthUser created = svc.resolveUser(profile);
        assertThat(created.getUsername()).isEqualTo("gh_12345");
        assertThat(created.getRoles()).containsExactly("USER");
        assertThat(store.findByUsername("gh_12345")).isPresent();
        // OAuth-only account has a random password — password login must fail.
        AuthService auth = new AuthService(store, new TokenService(p), p);
        assertThatThrownBy(() -> auth.authenticate("gh_12345", "password"))
                .isInstanceOf(AuthService.BadCredentialsException.class);

        AuthUser again = svc.resolveUser(new OAuthLoginService.OAuthProfile(
                "github", "12345", "renamed", "Renamed", "other@example.com"));
        assertThat(again.getUsername()).isEqualTo("gh_12345");
        assertThat(again.getDisplayName()).isEqualTo("The Octocat"); // existing account untouched
    }

    @Test
    void firstLoginBindsToExistingAccountWithSameEmail() {
        AuthProperties p = configured();
        InMemoryUserStore store = new InMemoryUserStore(p);
        AuthService auth = new AuthService(store, new TokenService(p), p);
        auth.register("alice", "pass1234", "Alice", "alice@example.com");
        OAuthLoginService svc = new OAuthLoginService(store, p);

        AuthUser bound = svc.resolveUser(new OAuthLoginService.OAuthProfile(
                "google", "109876543210", "alice@gmail.com", "Alice G", "ALICE@example.com"));
        assertThat(bound.getUsername()).isEqualTo("alice");
        assertThat(store.findByUsername("gg_109876543210")).isEmpty();
        // Original password keeps working — no account takeover or duplicate identity.
        assertThat(auth.authenticate("alice", "pass1234").getUsername()).isEqualTo("alice");
    }

    @Test
    void usernameIsSchemaSafeAndStable() {
        OAuthLoginService.OAuthProfile p =
                new OAuthLoginService.OAuthProfile("google", "109876543210123456789", null, null, null);
        assertThat(OAuthLoginService.usernameFor(p)).isEqualTo("gg_109876543210123456789");
        OAuthLoginService.OAuthProfile weird =
                new OAuthLoginService.OAuthProfile("github", "12 34@x", null, null, null);
        assertThat(OAuthLoginService.usernameFor(weird)).matches("[a-z0-9_.-]{3,32}");
    }

    @Test
    void githubCodeExchangeReadsProfileAndPrimaryEmail() {
        AuthProperties p = configured();
        Map<String, String> responses = new HashMap<>();
        responses.put("POST", "{\"access_token\":\"gho_token\",\"token_type\":\"bearer\"}");
        responses.put("https://api.github.com/user",
                "{\"id\":777,\"login\":\"octocat\",\"name\":\"The Octocat\",\"email\":null}");
        responses.put("https://api.github.com/user/emails",
                "[{\"email\":\"other@example.com\",\"primary\":false,\"verified\":true}," +
                        "{\"email\":\"primary@example.com\",\"primary\":true,\"verified\":true}]");
        OAuthLoginService svc = new FakeOAuth(new InMemoryUserStore(p), p, responses);

        OAuthLoginService.OAuthProfile profile = svc.exchange("github", "code-1", "http://localhost/cb");
        assertThat(profile.provider()).isEqualTo("github");
        assertThat(profile.subject()).isEqualTo("777");
        assertThat(profile.displayName()).isEqualTo("The Octocat");
        assertThat(profile.email()).isEqualTo("primary@example.com");
    }

    /** Stubs only the HTTP seams; all real logic stays under test. */
    private static class FakeOAuth extends OAuthLoginService {
        private final Map<String, String> responses;

        FakeOAuth(UserStore store, AuthProperties props, Map<String, String> responses) {
            super(store, props);
            this.responses = responses;
        }

        @Override
        protected String httpPostForm(String url, Map<String, String> form, Map<String, String> headers) {
            return responses.get("POST");
        }

        @Override
        protected String httpGetJson(String url, Map<String, String> headers) {
            return responses.get(url);
        }
    }
}
