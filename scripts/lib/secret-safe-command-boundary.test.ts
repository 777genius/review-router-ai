import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createDatabaseCredentialBoundary,
  createSecretSafePostgresInvocation,
  runSecretSafePostgresCommand,
} from "./secret-safe-command-boundary.mjs";

describe("secret-safe script command boundary", () => {
  it("starts PostgreSQL children in UTC without forwarding caller session options", () => {
    const directory = mkdtempSync(join(tmpdir(), "rr-command-timezone-"));
    try {
      const binary = join(directory, "psql");
      writeFileSync(
        binary,
        '#!/bin/sh\nprintf \'%s|%s\' "$PGTZ" "${PGOPTIONS-unset}"\n',
        { mode: 0o700 },
      );
      const result = runSecretSafePostgresCommand({
        databaseUrl: "postgresql://owner:password-canary@db.invalid/app",
        binary,
        environment: {
          PATH: process.env.PATH,
          PGTZ: "Europe/Chisinau",
          PGOPTIONS: "-c timezone=Europe/Paris",
        },
      });

      expect(result.stdout).toBe("UTC|unset");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("returns only structured evidence for an expected PostgreSQL failure", () => {
    const directory = mkdtempSync(join(tmpdir(), "rr-command-test-"));
    try {
      const binary = join(directory, "fake-psql");
      writeFileSync(
        binary,
        "#!/bin/sh\nprintf '%s' 'raw-stderr-canary: expected topology rejection' >&2\nexit 29\n",
        { mode: 0o700 },
      );
      chmodSync(binary, 0o700);

      const result = runSecretSafePostgresCommand({
        databaseUrl: "postgresql://owner:password-canary@db.invalid/app",
        binary,
        args: ["--no-psqlrc"],
        expectFailureContaining: "expected topology rejection",
      });

      expect(result).toEqual({ expectedFailure: true });
      expect(JSON.stringify(result)).not.toMatch(
        /raw-stderr-canary|password-canary/u,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps DSN, argv SQL, environment, stdout, and stderr canaries out of failures", () => {
    const directory = mkdtempSync(join(tmpdir(), "rr-command-test-"));
    try {
      const binary = join(directory, "fake-psql");
      writeFileSync(
        binary,
        "#!/bin/sh\nprintf '%s' 'stdout-command-canary'\nprintf '%s' 'stderr-command-canary' >&2\nexit 29\n",
        { mode: 0o700 },
      );
      chmodSync(binary, 0o700);
      let caught: unknown;
      try {
        runSecretSafePostgresCommand({
          databaseUrl:
            "postgresql://owner:dsn-command-canary@db.invalid/app?sslmode=require",
          binary,
          args: ["-Atc", "SELECT 'argv-sql-command-canary'"],
          environment: {
            PATH: "/usr/local/bin:/usr/bin:/bin",
            SECRET_ENV: "env-command-canary",
          },
        });
      } catch (error) {
        caught = error;
      }
      const serialized = `${String(caught)}${JSON.stringify(caught)}`;
      expect(serialized.length).toBeLessThan(1_536);
      expect(serialized).toContain('"code":"release_migration_step_failed"');
      expect(serialized).not.toMatch(
        /dsn-command-canary|stdout-command-canary|stderr-command-canary|argv-sql-command-canary|env-command-canary/u,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("exposes only a credential-file path to database-aware children", () => {
    const boundary = createDatabaseCredentialBoundary(
      "postgresql://owner:credential-file-canary@db.invalid/app",
      {
        PATH: "/usr/local/bin:/usr/bin:/bin",
        DATABASE_URL: "ambient-database-canary",
        GITHUB_TOKEN: "ambient-token-canary",
        PGTZ: "Europe/Chisinau",
        PGOPTIONS: "-c timezone=Europe/Paris",
      },
    );
    try {
      const serialized = JSON.stringify(boundary.environment);
      expect(serialized).toContain("REVIEW_ROUTER_DATABASE_URL_FILE");
      expect(serialized).not.toMatch(
        /credential-file-canary|ambient-database-canary|ambient-token-canary/u,
      );
      expect(boundary.environment).not.toHaveProperty("DATABASE_URL");
      expect(boundary.environment).not.toHaveProperty("GITHUB_TOKEN");
      expect(boundary.environment).not.toHaveProperty("PGTZ");
      expect(boundary.environment).not.toHaveProperty("PGOPTIONS");
      const credentialUrl = new URL(
        readFileSync(
          boundary.environment.REVIEW_ROUTER_DATABASE_URL_FILE,
          "utf8",
        ),
      );
      expect(credentialUrl.searchParams.get("options")).toBe("-c timezone=UTC");
      expect(credentialUrl.password).toBe("credential-file-canary");
    } finally {
      boundary.cleanup();
    }
  });

  it("consumes a credential file's canonical UTC option at the PostgreSQL boundary", () => {
    const boundary = createDatabaseCredentialBoundary(
      "postgresql://owner:round-trip-canary@db.invalid/app?sslmode=require",
    );
    try {
      const invocation = createSecretSafePostgresInvocation({
        databaseUrl: readFileSync(
          boundary.environment.REVIEW_ROUTER_DATABASE_URL_FILE,
          "utf8",
        ),
        environment: {
          PGTZ: "Europe/Chisinau",
          PGOPTIONS: "-c search_path=attacker",
        },
      });
      try {
        expect(invocation.environment.PGTZ).toBe("UTC");
        expect(invocation.environment.PGSSLMODE).toBe("require");
        expect(invocation.environment).not.toHaveProperty("PGOPTIONS");
        expect(JSON.stringify(invocation)).not.toMatch(
          /round-trip-canary|timezone=|search_path=|postgresql:\/\//u,
        );
      } finally {
        invocation.cleanup();
      }
    } finally {
      boundary.cleanup();
    }
  });

  it.each([
    "options=",
    "options=-c%20timezone%3DEurope%2FParis",
    "options=-c%20%20timezone%3DUTC",
    "options=-c%20timezone%3DUTC%20",
    "options=-c%20timezone%3DUTC%20-c%20search_path%3Dattacker",
    "options=-c%20timezone%3DUTC&options=-c%20timezone%3DUTC",
    "options=-c%20timezone%3DUTC&options=-c%20search_path%3Dattacker",
  ])("rejects noncanonical PostgreSQL startup options: %s", (parameters) => {
    expect(() =>
      createSecretSafePostgresInvocation({
        databaseUrl: `postgresql://owner@db.invalid/app?${parameters}`,
      }),
    ).toThrow("secret_safe_database_url_parameter_unsupported");
  });

  it.each(["Europe/Paris", "UTC"])(
    "rejects caller startup options before creating a canonical credential: %s",
    (timezone) => {
      const databaseUrl = new URL("postgresql://owner@db.invalid/app");
      databaseUrl.searchParams.set("options", `-c timezone=${timezone}`);
      expect(() => createDatabaseCredentialBoundary(databaseUrl)).toThrow(
        "secret_safe_database_url_parameter_unsupported",
      );
    },
  );

  it("moves SQL out of argv and keeps the password out of argv and env", () => {
    const invocation = createSecretSafePostgresInvocation({
      databaseUrl:
        "postgresql://owner:invocation-password-canary@db.invalid/app?sslmode=require",
      args: ["-X", "-Atc", "SELECT 'sql-input-canary'"],
    });
    try {
      const boundary = JSON.stringify({
        args: invocation.args,
        environment: invocation.environment,
      });
      expect(boundary).not.toMatch(
        /invocation-password-canary|sql-input-canary|postgresql:\/\//u,
      );
      expect(invocation.environment.PGCHANNELBINDING).toBe("disable");
      expect(invocation.input).toBe("SELECT 'sql-input-canary'");
      expect(invocation.args).toContain("-At");
    } finally {
      invocation.cleanup();
    }
  });
});
