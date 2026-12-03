export function Notice({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <p
      role="status"
      className="mb-5 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm leading-6 text-amber-100"
    >
      {children}
    </p>
  );
}
