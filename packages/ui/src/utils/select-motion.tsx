/** Shared trigger chevron and popup motion of the select controls. */
export function SelectChevron(): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      // The trigger carries `group`; Base UI marks it while the popup is open.
      className="block h-4 w-4 shrink-0 text-cyan-100 transition-transform duration-200 ease-out group-data-[popup-open]:rotate-180 motion-reduce:transition-none"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

export const selectPopupMotionClassName =
  "origin-[var(--transform-origin)] transition-[opacity,scale,translate] duration-150 ease-out data-[ending-style]:-translate-y-1 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[starting-style]:-translate-y-1 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:transition-none";
