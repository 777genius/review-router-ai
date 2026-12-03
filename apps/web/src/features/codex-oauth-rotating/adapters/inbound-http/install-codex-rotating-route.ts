import { readLocalRotatingInstallerSource } from "../../../workflow-provisioning/server";

export function handleInstallCodexRotatingGet(): Response {
  return new Response(readLocalRotatingInstallerSource(), {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/x-shellscript; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
