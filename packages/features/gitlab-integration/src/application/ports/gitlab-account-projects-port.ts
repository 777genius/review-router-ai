import type { ScmRepositoryCatalogPage } from "@reviewrouter/shared";

/** A read-only catalogue; this port cannot configure or claim any repository. */
export interface GitLabAccountProjectsPort {
  listAccountProjects(input: {
    readonly page: number;
    readonly perPage: number;
    readonly search?: string | undefined;
  }): Promise<ScmRepositoryCatalogPage>;
}
