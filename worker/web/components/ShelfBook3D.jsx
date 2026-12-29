import React from "react";
import { AnimatePresence, motion } from "motion/react";

const BOOK_SPRING = { type: "spring", stiffness: 360, damping: 28, mass: 0.9 };
const SETTLE_SPRING = { type: "spring", stiffness: 250, damping: 20, mass: 0.95 };

/**
 * A 3D multi-face upright clothbound Bible volume standing on an oak shelf.
 * Used both on the top Reading Queue shelf and inside the 4-row Bible Library
 * bookcase. Hovering pulls the book forward and pivots it in 3D to reveal the
 * clothbound front cover and layered cream parchment page block.
 */
export function ShelfBook3D({
  book,
  foot,
  titleAttr,
  ariaLabel,
  isCurrent = false,
  isPending = false,
  slipText = null,
  settleOrder = -1,
  enableLayout = true,
  hiddenForFlight = false,
  justReturned = false,
  onClick,
  buttonRef,
}) {
  const restRotateZ = isPending ? -4.5 : 0;
  const isSettling = settleOrder >= 0;
  const settleDelay = isSettling ? Math.min(settleOrder * 0.06, 0.36) : 0;

  return (
    <motion.button
      ref={buttonRef}
      type="button"
      layout={enableLayout ? "position" : false}
      data-code={book.code}
      className={
        "shelf-book-3d" +
        (isCurrent ? " is-current" : "") +
        (isPending ? " is-pending" : "") +
        (isSettling ? " is-settling" : "") +
        (justReturned ? " just-returned" : "")
      }
      aria-label={ariaLabel}
      title={titleAttr || undefined}
      style={{
        "--book-bg": book.bg,
        "--book-cover": book.cover,
        "--book-foil": book.foil,
        "--w-units": book.shelfW,
        "--h-units": book.shelfH,
        transformPerspective: 1100,
        visibility: hiddenForFlight ? "hidden" : "visible",
      }}
      initial={false}
      animate={{
        marginLeft: isPending ? 10 : 0,
        rotateZ: restRotateZ,
        rotateY: 0,
        y: 0,
        scaleX: isSettling ? [1, 1.035, 0.992, 1] : 1,
        scaleY: isSettling ? [1, 0.96, 1.015, 1] : 1,
        opacity: 1,
      }}
      whileHover={{
        y: -11,
        rotateY: -22,
        rotateZ: isPending ? -1.5 : 0,
      }}
      whileTap={{
        scale: 0.97,
        y: -5,
      }}
      transition={
        isSettling
          ? {
              marginLeft: { ...SETTLE_SPRING, delay: settleDelay },
              rotateZ: { ...SETTLE_SPRING, delay: settleDelay },
              scaleX: { duration: 0.44, times: [0, 0.42, 0.76, 1], delay: settleDelay, ease: "easeOut" },
              scaleY: { duration: 0.44, times: [0, 0.42, 0.76, 1], delay: settleDelay, ease: "easeOut" },
              layout: { ...SETTLE_SPRING, delay: settleDelay },
              default: BOOK_SPRING,
            }
          : BOOK_SPRING
      }
      onClick={(e) => onClick(book, e.currentTarget)}
    >
      {/* 3D Top Face: Cream parchment page block recessed inside hardcover overhang */}
      <span className="book-face-top" aria-hidden="true">
        <span className="page-block-top" />
      </span>

      {/* 3D Right Face: Textured front hardcover board visible when hovering/tilting */}
      <span className="book-face-cover" aria-hidden="true">
        <span className="cover-frame" />
      </span>

      {/* Optional crimson silk bookmark ribbon on active ("Next up") book */}
      {isCurrent && <span className="shelf-ribbon" aria-hidden="true" />}

      {/* Optional ivory bookmark slip on unsaved new picks — lifts & fades smoothly on save */}
      <AnimatePresence>
        {slipText && (
          <motion.span
            key="slip"
            className="shelf-slip"
            aria-hidden="true"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12, scale: 0.9 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            {slipText}
          </motion.span>
        )}
      </AnimatePresence>

      {/* Front Spine Face */}
      <span className="book-face-spine">
        <span className="spine-rib spine-rib-top" aria-hidden="true" />
        <span className="shelf-title">{book.name}</span>
        <span className="spine-rib spine-rib-bot" aria-hidden="true" />
        <span className="shelf-foot">{foot}</span>
      </span>
    </motion.button>
  );
}

/**
 * Empty recessed slot left behind on the 4-row Bible Library bookcase whenever
 * a book has been moved up onto the Reading Queue shelf, preserving the exact
 * physical footprint so neighboring books never shift to close the gap.
 */
export function EmptyBookSlot({ book, slotRef }) {
  return (
    <div
      ref={slotRef}
      className="library-empty-slot"
      data-empty-code={book.code}
      title={`${book.name} is on your Reading Bookshelf`}
      aria-label={`${book.name} (on reading bookshelf)`}
      style={{
        "--w-units": book.shelfW,
        "--h-units": book.shelfH,
      }}
    >
      <span className="empty-slot-label">{book.name}</span>
    </div>
  );
}
