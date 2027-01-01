package com.calebhabesh.linewatch.account;

import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface UserSessionRepository extends JpaRepository<UserSessionEntity, String> {
    /** Reads the session and its account in one statement. */
    @EntityGraph(attributePaths = "account")
    Optional<UserSessionEntity> findByTokenHash(String tokenHash);

    /**
     * Leaves the account to load on demand. Sign-out needs this one: it deletes a demo account, and Hibernate
     * refuses to delete an account that a loaded session holds directly.
     */
    Optional<UserSessionEntity> findSessionOnlyByTokenHash(String tokenHash);

    void deleteByTokenHash(String tokenHash);

    @Modifying
    @Query("delete from UserSessionEntity s where s.expiresAt < :now")
    int deleteExpiredSessions(Instant now);

    @Modifying
    @Query("delete from UserSessionEntity s where s.account.id = :accountId")
    int deleteByAccountId(String accountId);
}
