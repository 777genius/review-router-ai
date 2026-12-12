/** Routing is outside this isolated production-component browser qualification. */
export function useRouter() {
  return { refresh: () => window.location.reload() };
}
