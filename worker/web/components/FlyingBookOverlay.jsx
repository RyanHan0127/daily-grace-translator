import React from "react";
import { motion } from "motion/react";

/**
 * Rigid-body upright-to-upright 3D book flight overlay between the 4-row Bible
 * Library bookcase and the top Reading Queue bookshelf.
 *
 * Every book has the exact same physical upright dimensions (shelfW x shelfH)
 * in both bookcases, so it glides cleanly in a gentle 3D arc with a subtle
 * front-cover glimpse (rotateY) and zero width/height resizing.
 */
export function FlyingBookOverlay({ flights, onComplete }) {
  if (!flights.length) return null;

  return (
    <div className="flight-layer" aria-hidden="true">
      {flights.map((f) => {
        const isToQueue = f.direction === "to-queue";
        const startCx = f.from.left + f.from.width / 2;
        const startCy = f.from.top + f.from.height / 2;
        const endCx = f.to.left + f.to.width / 2;
        const endCy = f.to.top + f.to.height / 2;

        const bookW = Math.round(f.from.width) || f.book.shelfW || 42;
        const bookH = Math.round(f.from.height) || f.book.shelfH || 170;

        const midCx = (startCx + endCx) / 2;
        const midCy = isToQueue
          ? Math.min(startCy, endCy) - 44
          : Math.min(startCy, endCy) - 26;

        const startRotZ = isToQueue ? 0 : (f.fromPending ? -4.5 : 0);
        const endRotZ = isToQueue ? -4.5 : 0;

        return (
          <motion.div
            key={f.id}
            className="flying-book-upright"
            style={{
              "--book-bg": f.book.bg,
              "--book-cover": f.book.cover,
              "--book-foil": f.book.foil,
              left: 0,
              top: 0,
              width: bookW,
              height: bookH,
            }}
            initial={{
              x: startCx,
              y: startCy,
              translateX: "-50%",
              translateY: "-50%",
              rotateZ: startRotZ,
              rotateY: 0,
              scale: 1,
              opacity: 0.99,
            }}
            animate={{
              x: [startCx, midCx, endCx],
              y: [startCy, midCy, endCy],
              rotateZ: [startRotZ, isToQueue ? -6 : 5, endRotZ],
              rotateY: [0, isToQueue ? -24 : 22, 0],
              scale: [1, 1.07, 1],
              opacity: [0.99, 1, 0.98],
            }}
            transition={{
              duration: 0.44,
              times: [0, 0.5, 1],
              ease: [0.22, 1, 0.36, 1],
            }}
            onAnimationComplete={() => onComplete(f.id)}
          >
            <span className="spine-rib spine-rib-top" />
            <span className="shelf-title">{f.book.name}</span>
            <span className="spine-rib spine-rib-bot" />
            <span className="shelf-foot">{f.book.chapters} ch</span>
          </motion.div>
        );
      })}
    </div>
  );
}
