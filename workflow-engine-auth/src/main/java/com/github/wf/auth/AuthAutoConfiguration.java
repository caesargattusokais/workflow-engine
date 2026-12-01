package com.github.wf.auth;

import jakarta.servlet.Filter;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;

/** Auto-wires the auth module when it is on the classpath. */
@AutoConfiguration
@EnableConfigurationProperties(AuthProperties.class)
public class AuthAutoConfiguration {

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(UserStore.class)
    public UserStore userStore(AuthProperties props) {
        return new InMemoryUserStore(props);
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(TokenService.class)
    public TokenService tokenService(AuthProperties props) {
        return new TokenService(props);
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(AuthService.class)
    public AuthService authService(UserStore store, TokenService tokens, AuthProperties props) {
        return new AuthService(store, tokens, props);
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(AuthController.class)
    public AuthController authController(AuthService authService, AuthProperties props) {
        return new AuthController(authService, props);
    }

    // ── Third-party OAuth login ──────────────────────────────────────────

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(OAuthLoginService.class)
    public OAuthLoginService oauthLoginService(UserStore userStore, AuthProperties props) {
        return new OAuthLoginService(userStore, props);
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(OAuthController.class)
    public OAuthController oauthController(OAuthLoginService oauth, AuthService authService, AuthProperties props) {
        return new OAuthController(oauth, authService, props);
    }

    // ── Group administration ────────────────────────────────────────────

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(GroupStore.class)
    public GroupStore groupStore(AuthProperties props, UserStore userStore,
                                 ObjectProvider<javax.sql.DataSource> dataSource) {
        // Match the user-store flavour: JDBC users get JDBC groups, in-memory
        // users get in-memory groups.
        if (userStore instanceof JdbcUserStore && dataSource.getIfAvailable() != null) {
            return new JdbcGroupStore(new org.springframework.jdbc.core.JdbcTemplate(dataSource.getObject()), props);
        }
        return new InMemoryGroupStore(props);
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(InvitationStore.class)
    public InvitationStore invitationStore(UserStore userStore,
                                           ObjectProvider<javax.sql.DataSource> dataSource) {
        // Match the user-store flavour, same as groupStore above.
        if (userStore instanceof JdbcUserStore && dataSource.getIfAvailable() != null) {
            return new JdbcInvitationStore(new org.springframework.jdbc.core.JdbcTemplate(dataSource.getObject()));
        }
        return new InMemoryInvitationStore();
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(GroupService.class)
    public GroupService groupService(UserStore userStore, GroupStore groupStore,
                                     InvitationStore invitationStore,
                                     ObjectProvider<GroupUsageChecker> usageChecker) {
        return new GroupService(userStore, groupStore, usageChecker.getIfAvailable(), invitationStore);
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(GroupController.class)
    public GroupController groupController(GroupService groupService) {
        return new GroupController(groupService);
    }

    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean(AuthenticationFilter.class)
    public FilterRegistrationBean<AuthenticationFilter> authenticationFilter(AuthService authService, AuthProperties props) {
        AuthenticationFilter filter = new AuthenticationFilter(authService, props);
        FilterRegistrationBean<AuthenticationFilter> reg = new FilterRegistrationBean<>(filter);
        reg.addUrlPatterns("/api/*");
        reg.setOrder(org.springframework.core.Ordered.HIGHEST_PRECEDENCE + 10);
        return reg;
    }
}
