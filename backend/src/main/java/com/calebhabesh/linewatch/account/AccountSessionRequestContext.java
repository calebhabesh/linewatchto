package com.calebhabesh.linewatch.account;

import java.time.Instant;
import java.util.Optional;
import org.springframework.stereotype.Component;
import org.springframework.web.context.annotation.RequestScope;

@Component
@RequestScope
public class AccountSessionRequestContext {
    private boolean validated;
    private boolean renewalRequired;
    private boolean accountReuseAllowed;
    private ValidatedSession validatedSession;

    public void markValidated(boolean renewalRequired) {
        this.validated = true;
        this.renewalRequired = this.renewalRequired || renewalRequired;
    }

    public boolean shouldRenewCookie() {
        return validated && renewalRequired;
    }

    /** Lets the handler use the account read before it ran. Off unless the interceptor asks for it. */
    public void allowAccountReuse() {
        accountReuseAllowed = true;
    }

    public void rememberValidatedSession(String tokenHash, Instant expiresAt, AccountEntity account) {
        if (accountReuseAllowed) {
            validatedSession = new ValidatedSession(tokenHash, expiresAt, account);
        }
    }

    /** The session read earlier in this request, if it belongs to this token. */
    public Optional<ValidatedSession> validatedSession(String tokenHash) {
        return Optional.ofNullable(validatedSession).filter(session -> session.tokenHash().equals(tokenHash));
    }

    /** The account is detached: changes to it are never saved. */
    public record ValidatedSession(String tokenHash, Instant expiresAt, AccountEntity account) {}
}
