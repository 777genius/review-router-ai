/** Keyboard focus as a quiet tint, never a ring. */
export const softFocusClass =
  "focus-visible:bg-cyan-300/[0.12] focus-visible:outline-none!";

/** Flat header controls: no frame, only a quiet tint on hover and when open. */
export const headerControlClass = `shrink-0 rounded-md text-cyan-100 transition-colors hover:bg-cyan-300/[0.08] hover:text-cyan-50 data-[state=open]:bg-cyan-300/[0.08] ${softFocusClass}`;

export const headerIconControlClass = `${headerControlClass} inline-grid h-11 w-11 place-items-center lg:h-9 lg:w-9`;
