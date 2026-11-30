import { z } from "zod";
import { normalizeGitLabProviderInstance } from "./gitlab-provider-instance";

export const externalIdentityProviderSchema = z.enum(["github", "gitlab"]);

export type ExternalIdentityProvider = z.infer<
  typeof externalIdentityProviderSchema
>;

const externalIdentityMetadata = {
  externalUserId: z.string().min(1),
  login: z.string().min(1),
  primaryEmail: z.string().email().nullable().optional(),
  avatarUrl: z.string().url().nullable().optional(),
};

export const gitlabExternalIdentitySchema = z.object({
  ...externalIdentityMetadata,
  provider: z.literal("gitlab"),
  providerInstance: z.string().transform(normalizeGitLabProviderInstance),
});

export const externalIdentitySchema = z.discriminatedUnion("provider", [
  z.object({ ...externalIdentityMetadata, provider: z.literal("github") }),
  gitlabExternalIdentitySchema,
]);

export type ExternalIdentity = z.infer<typeof externalIdentitySchema>;

export function parseExternalIdentity(input: unknown): ExternalIdentity {
  return externalIdentitySchema.parse(input);
}
