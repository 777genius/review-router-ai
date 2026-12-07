export function readGitHubCliBearerToken(request: Request): string {
  const authorization = request.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer\\s+(\\S+)$/i);
  const token = match?.[1];
  if (!token || token.length < 16 || token.length > 4096) {
    throw new Error("github_cli_token_required");
  }
  return token;
}
