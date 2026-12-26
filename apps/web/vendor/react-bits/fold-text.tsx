/**
 * FoldText from React Bits (https://reactbits.dev/text-animations/fold-text,
 * registry item FoldText-TS-CSS) by David Haz.
 * License: MIT + Commons Clause. It is used here as part of an application;
 * the component itself must not be sold or redistributed standalone. Full
 * license text: ./LICENSE.md. See also NOTICE.
 *
 * Adapted: only the word split, top-hinge paper fold on mount is kept, and it
 * runs as CSS keyframes instead of GSAP. The words are the server-rendered
 * text itself, so the heading reads and displays without JavaScript and is not
 * hidden again when the page hydrates.
 */
import { type CSSProperties } from "react";
import "./fold-text.css";

export default function FoldText({
  text,
  startIndex = 0,
}: {
  readonly text: string;
  /** Words already unfolding before this line, to keep one stagger sequence. */
  readonly startIndex?: number;
}): React.ReactElement {
  return (
    <span className="fold-text">
      {text.split(/(\s+)/).map((part, index) =>
        /^\s*$/.test(part) ? (
          part
        ) : (
          <span
            className="fold-text-segment"
            key={index}
            style={{ "--fold-index": startIndex + index / 2 } as CSSProperties}
          >
            <span className="fold-text-piece" data-fold-text={part}>
              {part}
            </span>
          </span>
        ),
      )}
    </span>
  );
}
