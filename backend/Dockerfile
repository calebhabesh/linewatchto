FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY backend/pom.xml backend/pom.xml
COPY backend/src backend/src
RUN mvn -f backend/pom.xml -DskipTests package \
    && java -Djarmode=tools -jar backend/target/linewatch-backend-0.0.1-SNAPSHOT.jar extract --destination /workspace/app \
    && mv /workspace/app/linewatch-backend-0.0.1-SNAPSHOT.jar /workspace/app/app.jar

FROM eclipse-temurin:21-jre
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system linewatch \
    && useradd --system --gid linewatch --home-dir /app --shell /usr/sbin/nologin linewatch

# Unpacked, because the class archive below cannot cover jars nested in the application jar.
COPY --from=build --chown=linewatch:linewatch /workspace/app /app

# A start that stops once the beans exist, before the web server or any job, to record the classes it
# loads. Later starts map them from app.jsa instead of parsing them again. It has no database, so
# migrations and schema checks are off for this run only. -Xshare:on fails the build on an unusable archive.
RUN java -XX:ArchiveClassesAtExit=/app/app.jsa -Dspring.context.exit=onRefresh \
      -Dspring.flyway.enabled=false -Dspring.jpa.hibernate.ddl-auto=none \
      -Dspring.jpa.properties.hibernate.boot.allow_jdbc_metadata_access=false \
      -Dspring.jpa.database-platform=org.hibernate.dialect.PostgreSQLDialect \
      -jar /app/app.jar \
    && java -Xshare:on -XX:SharedArchiveFile=/app/app.jsa -cp /app/app.jar -version

ENV SERVER_PORT=8080
EXPOSE 8080

USER linewatch
# An archive that does not match the JVM is ignored, and the start is only slower.
ENTRYPOINT ["java", "-XX:SharedArchiveFile=/app/app.jsa", "-jar", "/app/app.jar"]
