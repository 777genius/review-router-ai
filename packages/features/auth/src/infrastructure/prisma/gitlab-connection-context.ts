import type { PrismaClient } from "@prisma/client";
import type { GitLabConnectionConfiguration } from "../../domain/gitlab-connection";
import type { GitHubUserAuthorizationEnvironment } from "../github/github-user-authorization-authority";

/** One immutable application/client/instance binding for this repository instance. */
export interface GitLabConnectionContext {
  readonly prisma: PrismaClient;
  readonly configuration: GitLabConnectionConfiguration;
  readonly env: GitHubUserAuthorizationEnvironment;
}
