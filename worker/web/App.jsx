import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { MotionConfig } from "motion/react";
import { ShelfBook3D, EmptyBookSlot } from "./components/ShelfBook3D.jsx";
import { FlyingBookOverlay } from "./components/FlyingBookOverlay.jsx";

function countAwaitingReaders(awaiting) {
  if (!awaiting || !awaiting.readersByMsg) return 0;
  const seen = new Set();
  for (const list of Object.values(awaiting.readersByMsg)) {
    if (Array.isArray(list)) for (const id of list) seen.add(id);
  }
  return seen.size;
}

function reducedMotionEnabled() {
  return typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function App({ boot }) {
  const bookMap = useMemo(() => new Map(boot.books.map((b) => [b.code, b])), [boot.books]);

  // Group all 66 books into the 4 canonical bookcase rows:
  //   Row 1 & Row 2 = Old Testament
  //   Row 3 & Row 4 = New Testament
  const bookcaseRows = useMemo(() => {
    const sections = boot.sections || [];
    const booksBySection = new Map();
    for (const s of sections) booksBySection.set(s.id, []);
    for (const b of boot.books) {
      const list = booksBySection.get(b.section);
      if (list) list.push(b);
    }
    return [1, 2, 3, 4].map((rowNum) => {
      const rowSections = sections
        .filter((s) => s.row === rowNum)
        .map((s) => ({ ...s, books: booksBySection.get(s.id) || [] }));
      return {
        row: rowNum,
        testament: rowNum <= 2 ? "OT" : "NT",
        sections: rowSections,
      };
    });
  }, [boot.books, boot.sections]);

  const [savedState, setSavedState] = useState(boot.state);
  const [pendingBooks, setPendingBooks] = useState([]);
  const [pendingRemovals, setPendingRemovals] = useState(() => new Set());
  const [pendingRemoveCurrent, setPendingRemoveCurrent] = useState(false);

  const [version, setVersion] = useState(boot.state.version || "NLT");
  const [runKey, setRunKey] = useState("");
  const [busy, setBusy] = useState(null); // "save" | "preview" | "mark_read" | "webhook" | null
  const [feedback, setFeedback] = useState(null); // { message, kind }
  const [previewData, setPreviewData] = useState(null);

  // Top queue shelf scroll arrows
  const trackRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Ref registries for pixel-exact 3D upright-to-upright flights
  const queueRefs = useRef(new Map());
  const libraryRefs = useRef(new Map());
  const flightSeq = useRef(0);

  const [flights, setFlights] = useState([]);
  const [hiddenQueueCodes, setHiddenQueueCodes] = useState(() => new Set());
  const [hiddenLibraryCodes, setHiddenLibraryCodes] = useState(() => new Set());
  const [returnedCode, setReturnedCode] = useState(null);

  const booksInQueue = useMemo(() => {
    const set = new Set();
    if (savedState.current && !pendingRemoveCurrent) set.add(savedState.current.book);
    savedState.queue.forEach((code, idx) => {
      if (!pendingRemovals.has(idx)) set.add(code);
    });
    for (const code of pendingBooks) set.add(code);
    return set;
  }, [savedState, pendingRemoveCurrent, pendingRemovals, pendingBooks]);

  const otRemaining = useMemo(
    () => boot.books.filter((b) => b.testament === "OT" && !booksInQueue.has(b.code)).length,
    [boot.books, booksInQueue],
  );
  const ntRemaining = useMemo(
    () => boot.books.filter((b) => b.testament === "NT" && !booksInQueue.has(b.code)).length,
    [boot.books, booksInQueue],
  );

  // Ordered items standing on the top Reading Queue Bookshelf (left -> right)
  const shelfItems = useMemo(() => {
    const items = [];
    if (savedState.current && !pendingRemoveCurrent) {
      const b = bookMap.get(savedState.current.book);
      if (b) {
        items.push({
          key: `current-${b.code}`,
          kind: "current",
          book: b,
          foot: `Ch ${savedState.current.chapter}/${b.chapters}`,
          titleAttr: `${b.name} · Next up (Chapter ${savedState.current.chapter} of ${b.chapters}) — click to return to library`,
          isCurrent: true,
          isPending: false,
          slipText: null,
        });
      }
    }

    let visibleSavedPos = 0;
    savedState.queue.forEach((code, idx) => {
      if (pendingRemovals.has(idx)) return;
      const b = bookMap.get(code);
      if (!b) return;
      visibleSavedPos++;
      const promoted = pendingRemoveCurrent && visibleSavedPos === 1;
      items.push({
        key: `saved-${idx}-${b.code}`,
        kind: "saved",
        queueIndex: idx,
        book: b,
        foot: promoted ? `Ch 1/${b.chapters}` : `#${visibleSavedPos}`,
        titleAttr: `${b.name} · ${promoted ? "Next up after save" : `Queued #${visibleSavedPos}`} (${b.chapters} chapters) — click to return to library`,
        isCurrent: promoted,
        isPending: false,
        slipText: null,
      });
    });

    pendingBooks.forEach((code, idx) => {
      const b = bookMap.get(code);
      if (!b) return;
      items.push({
        key: `pending-${b.code}`,
        kind: "pending",
        pendingIndex: idx,
        book: b,
        foot: `${b.chapters} ch`,
        titleAttr: `${b.name} · Unsaved pick +${idx + 1} — click to return to library`,
        isCurrent: false,
        isPending: true,
        slipText: `+${idx + 1}`,
      });
    });

    return items;
  }, [savedState, pendingRemoveCurrent, pendingRemovals, pendingBooks, bookMap]);

  const updateRailArrows = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    setCanScrollLeft(track.scrollLeft > 2);
    setCanScrollRight(track.scrollLeft + track.clientWidth < track.scrollWidth - 2);
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(updateRailArrows);
    window.addEventListener("resize", updateRailArrows);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", updateRailArrows);
    };
  }, [shelfItems.length, updateRailArrows]);

  const scrollShelfRowToBook = useCallback((el) => {
    const rowScroll = el?.closest(".library-row-scroll");
    if (!rowScroll) return;
    const boxRect = rowScroll.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const visible = elRect.left >= boxRect.left + 4 && elRect.right <= boxRect.right - 4;
    if (!visible) {
      const relLeft = elRect.left - boxRect.left + rowScroll.scrollLeft;
      const targetLeft = relLeft - rowScroll.clientWidth / 2 + elRect.width / 2;
      rowScroll.scrollLeft = Math.max(
        0,
        Math.min(targetLeft, rowScroll.scrollWidth - rowScroll.clientWidth),
      );
    }
  }, []);

  // Pull a book off the 4-row library bookcase -> leave empty slot behind -> fly upright onto top queue shelf
  const handleSelectBook = useCallback((book, libEl) => {
    if (booksInQueue.has(book.code)) return;
    const from = libEl?.getBoundingClientRect();
    const skipAnim = !from || reducedMotionEnabled();

    if (!skipAnim) {
      setHiddenQueueCodes((prev) => new Set(prev).add(book.code));
    }
    setPendingBooks((prev) => [...prev, book.code]);

    if (skipAnim) return;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const track = trackRef.current;
        if (track) {
          const prevBehavior = track.style.scrollBehavior;
          track.style.scrollBehavior = "auto";
          track.scrollLeft = track.scrollWidth;
          track.style.scrollBehavior = prevBehavior;
        }
        const targetEl = queueRefs.current.get(book.code);
        if (!targetEl) {
          setHiddenQueueCodes((prev) => {
            const next = new Set(prev);
            next.delete(book.code);
            return next;
          });
          return;
        }
        const to = targetEl.getBoundingClientRect();
        const id = ++flightSeq.current;
        setFlights((prev) => [...prev, { id, book, direction: "to-queue", from, to }]);
      });
    });
  }, [booksInQueue]);

  // Click any standing book on the top queue shelf -> fly upright straight back into its waiting empty slot below
  const handleRemoveShelfItem = useCallback((item, queueEl) => {
    const book = item.book;
    const from = queueEl?.getBoundingClientRect();
    const skipAnim = !from || reducedMotionEnabled();

    if (!skipAnim) {
      setHiddenLibraryCodes((prev) => new Set(prev).add(book.code));
    }

    if (item.kind === "current") {
      setPendingRemoveCurrent(true);
    } else if (item.kind === "saved") {
      setPendingRemovals((prev) => new Set(prev).add(item.queueIndex));
    } else if (item.kind === "pending") {
      setPendingBooks((prev) => prev.filter((_, idx) => idx !== item.pendingIndex));
    }

    if (skipAnim) {
      setReturnedCode(book.code);
      setTimeout(() => setReturnedCode((cur) => (cur === book.code ? null : cur)), 600);
      return;
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const targetEl = libraryRefs.current.get(book.code);
        if (!targetEl) {
          setHiddenLibraryCodes((prev) => {
            const next = new Set(prev);
            next.delete(book.code);
            return next;
          });
          return;
        }
        scrollShelfRowToBook(targetEl);
        const to = targetEl.getBoundingClientRect();
        const id = ++flightSeq.current;
        setFlights((prev) => [
          ...prev,
          { id, book, direction: "to-library", fromPending: item.isPending, from, to },
        ]);
      });
    });
  }, [scrollShelfRowToBook]);

  const handleFlightComplete = useCallback((id) => {
    setFlights((prev) => {
      const done = prev.find((f) => f.id === id);
      if (done) {
        if (done.direction === "to-queue") {
          setHiddenQueueCodes((s) => {
            const next = new Set(s);
            next.delete(done.book.code);
            return next;
          });
          requestAnimationFrame(updateRailArrows);
        } else {
          setHiddenLibraryCodes((s) => {
            const next = new Set(s);
            next.delete(done.book.code);
            return next;
          });
          setReturnedCode(done.book.code);
          setTimeout(() => setReturnedCode((cur) => (cur === done.book.code ? null : cur)), 600);
        }
      }
      return prev.filter((f) => f.id !== id);
    });
  }, [updateRailArrows]);

  const handleSave = async (e) => {
    e.preventDefault();
    const key = runKey.trim();
    if (!key) {
      setFeedback({ message: "Please enter RUN_KEY to save changes.", kind: "err" });
      return;
    }
    setBusy("save");
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({
          action: "save",
          key,
          version,
          books: pendingBooks.join(","),
          removeIndices: [...pendingRemovals].join(","),
          removeCurrent: pendingRemoveCurrent ? "1" : "",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ message: data.error || "Could not save changes.", kind: "err" });
        return;
      }
      setSavedState(data.state);
      setVersion(data.state.version);
      setPendingBooks([]);
      setPendingRemovals(new Set());
      setPendingRemoveCurrent(false);
      setFeedback({ message: data.message || "Saved Bible reading shelf and version.", kind: "ok" });
    } catch (err) {
      setFeedback({ message: "Network error: " + (err.message || err), kind: "err" });
    } finally {
      setBusy(null);
    }
  };

  const handlePreview = async () => {
    const key = runKey.trim();
    if (!key) {
      setFeedback({ message: "Please enter RUN_KEY to preview the next chapter.", kind: "err" });
      return;
    }
    setBusy("preview");
    setPreviewData(null);
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ action: "preview", key }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ message: data.error || "Preview failed.", kind: "err" });
        return;
      }
      setPreviewData(data);
      setFeedback({ message: "Preview ready (nothing posted, chapter not advanced).", kind: "ok" });
    } catch (err) {
      setFeedback({ message: "Preview failed: " + (err.message || err), kind: "err" });
    } finally {
      setBusy(null);
    }
  };

  const handleMarkRead = async () => {
    const key = runKey.trim();
    if (!key) {
      setFeedback({ message: "Please enter RUN_KEY to mark the current chapter read.", kind: "err" });
      return;
    }
    setBusy("mark_read");
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ action: "mark_read", key }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ message: data.error || "Could not mark chapter read.", kind: "err" });
        return;
      }
      setSavedState(data.state);
      setFeedback({ message: data.message || "Marked current chapter read.", kind: "ok" });
    } catch (err) {
      setFeedback({ message: "Network error: " + (err.message || err), kind: "err" });
    } finally {
      setBusy(null);
    }
  };

  const handleSetupWebhook = async () => {
    const key = runKey.trim();
    if (!key) {
      setFeedback({ message: "Please enter RUN_KEY to register the Telegram webhook.", kind: "err" });
      return;
    }
    setBusy("webhook");
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ action: "setup_webhook", key }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ message: data.error || "Webhook registration failed.", kind: "err" });
        return;
      }
      setFeedback({ message: data.message || "Telegram reaction webhook registered.", kind: "ok" });
    } catch (err) {
      setFeedback({ message: "Network error: " + (err.message || err), kind: "err" });
    } finally {
      setBusy(null);
    }
  };

  const removedCount = pendingRemovals.size + (pendingRemoveCurrent ? 1 : 0);
  const pillParts = [];
  if (pendingBooks.length) pillParts.push(`+${pendingBooks.length} to shelve`);
  if (removedCount) pillParts.push(`-${removedCount} to remove`);

  const summaryParts = [];
  if (savedState.current && !pendingRemoveCurrent) {
    const cur = bookMap.get(savedState.current.book);
    summaryParts.push(`Next chapter: ${cur ? cur.name : savedState.current.book} ${savedState.current.chapter}`);
  } else {
    const firstKept = savedState.queue.find((_, idx) => !pendingRemovals.has(idx));
    if (firstKept) {
      const b = bookMap.get(firstKept);
      summaryParts.push(`Next after save: ${b ? b.name : firstKept} 1`);
    } else {
      summaryParts.push("No active book yet");
    }
  }
  const keptQueued = savedState.queue.length - pendingRemovals.size;
  summaryParts.push(`${keptQueued} saved on shelf`);
  if (removedCount) summaryParts.push(`${removedCount} pending removal`);
  if (pendingBooks.length) {
    const names = pendingBooks.map((c, i) => `${i + 1}. ${bookMap.get(c)?.name || c}`).join(" → ");
    summaryParts.push(`Adding: ${names}`);
  }

  const awaiting = savedState.awaiting;
  const awaitingBook = awaiting ? bookMap.get(awaiting.book) : null;
  const awaitingLabel = awaiting
    ? `${awaitingBook ? awaitingBook.name : awaiting.book} ${awaiting.chapter} (${awaiting.version})`
    : "";
  const awaitingReacted = awaiting ? countAwaitingReaders(awaiting) : 0;

  const renderLibraryRow = (rowObj) => (
    <div key={rowObj.row} className="library-shelf-tier" data-row={rowObj.row}>
      <div className="library-alcove">
        <div className="shelf-lamp-glow" aria-hidden="true" />
        <div className="library-row-scroll">
          {rowObj.sections.map((sec, sIdx) => (
            <React.Fragment key={sec.id}>
              {sIdx > 0 && <div className="section-wood-divider" aria-hidden="true" />}
              <div
                className={"library-section-group" + (sec.books.length === 1 ? " is-solo" : "")}
                data-section={sec.id}
              >
                <div className="section-plaque">{sec.label}</div>
                <div className="section-books">
                  {sec.books.map((book) =>
                    booksInQueue.has(book.code) ? (
                      <EmptyBookSlot
                        key={book.code}
                        book={book}
                        slotRef={(node) => {
                          if (node) libraryRefs.current.set(book.code, node);
                        }}
                      />
                    ) : (
                      <ShelfBook3D
                        key={book.code}
                        book={book}
                        foot={`${book.chapters} ch`}
                        ariaLabel={`Add ${book.name} to reading bookshelf`}
                        titleAttr={`${book.name} (${sec.label} · ${book.chapters} chapters) — click to move onto reading bookshelf`}
                        enableLayout={false}
                        hiddenForFlight={hiddenLibraryCodes.has(book.code)}
                        justReturned={returnedCode === book.code}
                        onClick={handleSelectBook}
                        buttonRef={(node) => {
                          if (node) libraryRefs.current.set(book.code, node);
                          else libraryRefs.current.delete(book.code);
                        }}
                      />
                    ),
                  )}
                </div>
              </div>
            </React.Fragment>
          ))}
        </div>
      </div>
      <div className="oak-plank oak-plank-inner" aria-hidden="true" />
    </div>
  );

  const otRows = bookcaseRows.filter((r) => r.testament === "OT");
  const ntRows = bookcaseRows.filter((r) => r.testament === "NT");

  return (
    <MotionConfig reducedMotion="user">
      <div className="wrap">
        <header>
          <div>
            <div className="eyebrow">Under Father&apos;s Wings As One</div>
            <h1>Bible Reading Library</h1>
            <p className="subtitle">
              Daily at {boot.slotsLabel} · {boot.lastRunText}
            </p>
          </div>
          <nav className="nav-links">
            <a href="/">Status</a>
            <a href="/run">Devotional Run</a>
          </nav>
        </header>

        {!boot.hasBibleChat && (
          <div className="banner banner-warn">
            BIBLE_CHAT_ID secret is not set on the Worker yet — queue changes will save, and daily
            delivery will activate once BIBLE_CHAT_ID is added.
          </div>
        )}
        {!boot.hasRunKey && (
          <div className="banner banner-warn">
            RUN_KEY secret is not set on the Worker — saving changes is disabled until RUN_KEY is
            configured.
          </div>
        )}

        {/* TOP: Reading Queue Oak Bookshelf */}
        <section className="card" aria-label="Reading bookshelf queue">
          <div className="section-head">
            <h2 className="section-title">
              Reading Bookshelf
              <span className="pill pill-accent" id="version-pill">
                {savedState.version}
              </span>
              {pillParts.length > 0 && (
                <span className="pill pill-pending" id="pending-pill">
                  {pillParts.join(" · ")}
                </span>
              )}
            </h2>
            <div className="queue-controls">
              <button
                type="button"
                className="rail-btn"
                id="rail-left"
                aria-label="Scroll bookshelf left"
                disabled={!canScrollLeft}
                onClick={() => trackRef.current?.scrollBy({ left: -240, behavior: "smooth" })}
              >
                &lsaquo;
              </button>
              <button
                type="button"
                className="rail-btn"
                id="rail-right"
                aria-label="Scroll bookshelf right"
                disabled={!canScrollRight}
                onClick={() => trackRef.current?.scrollBy({ left: 240, behavior: "smooth" })}
              >
                &rsaquo;
              </button>
            </div>
          </div>

          {awaiting && (
            <div
              className={"gate-bar " + (awaiting.completed ? "is-ready" : "is-waiting")}
              id="gate-bar"
            >
              <span id="gate-text">
                {awaiting.completed
                  ? awaiting.overridden
                    ? `Marked read (override): ${awaitingLabel} — next chapter ready at 5:30 PM.`
                    : `Both read ${awaitingLabel} (${awaitingReacted}/${boot.requiredReaders} reacted) — next chapter ready at 5:30 PM.`
                  : `Waiting on ${awaitingLabel} (${awaitingReacted}/${boot.requiredReaders} reacted) — next chapter held until both react.`}
              </span>
              {!awaiting.completed && (
                <button
                  type="button"
                  className="gate-btn"
                  id="mark-read-btn"
                  disabled={!boot.hasRunKey || busy !== null}
                  onClick={handleMarkRead}
                >
                  Mark as Read
                </button>
              )}
            </div>
          )}

          <div className="bookshelf-cabinet">
            <div className="shelf-alcove">
              <div className="shelf-lamp-glow" aria-hidden="true" />
              <div
                className="queue-track"
                id="queue-track"
                ref={trackRef}
                tabIndex={0}
                aria-live="polite"
                onScroll={updateRailArrows}
              >
                {shelfItems.length === 0 ? (
                  <div className="q-empty">
                    Your reading shelf is empty — pull any volume from the Bible bookcase below to
                    line up your reading order.
                  </div>
                ) : (
                  shelfItems.map((item) => (
                    <ShelfBook3D
                      key={item.key}
                      book={item.book}
                      foot={item.foot}
                      ariaLabel={`Return ${item.book.name} to Bible library`}
                      titleAttr={item.titleAttr}
                      isCurrent={item.isCurrent}
                      isPending={item.isPending}
                      slipText={item.slipText}
                      enableLayout
                      hiddenForFlight={hiddenQueueCodes.has(item.book.code)}
                      onClick={(_, el) => handleRemoveShelfItem(item, el)}
                      buttonRef={(node) => {
                        if (node) queueRefs.current.set(item.book.code, node);
                        else queueRefs.current.delete(item.book.code);
                      }}
                    />
                  ))
                )}
              </div>
            </div>
            <div className="oak-plank" aria-hidden="true" />
          </div>

          <div className="queue-footer">
            <span id="queue-summary">{summaryParts.join(" · ")}</span>
            <span className="footer-actions">
              {removedCount > 0 && (
                <button
                  type="button"
                  className="link-btn"
                  id="undo-removals"
                  onClick={() => {
                    setPendingRemovals(new Set());
                    setPendingRemoveCurrent(false);
                  }}
                >
                  Undo removals ({removedCount})
                </button>
              )}
              {pendingBooks.length > 0 && (
                <button
                  type="button"
                  className="link-btn"
                  id="clear-pending"
                  onClick={() => setPendingBooks([])}
                >
                  Clear new picks
                </button>
              )}
            </span>
          </div>
        </section>

        {/* MIDDLE: Unified 4-Row Oak Bible Library Bookcase (Top 2 = OT, Bottom 2 = NT) */}
        <section className="card bookcase-card" aria-label="Complete Bible library bookcase">
          <div className="section-head">
            <h2 className="section-title">The Bible Bookcase</h2>
            <span className="bookcase-legend">
              Click any volume to move it onto your Reading Bookshelf
            </span>
          </div>

          <div className="grand-bookcase">
            {/* Old Testament (Rows 1 & 2) */}
            <div className="testament-banner">
              <span className="testament-title">Old Testament</span>
              <span className="testament-count" id="ot-count">
                {otRemaining} of 39 on shelf
              </span>
            </div>
            <div id="ot-shelves">{otRows.map(renderLibraryRow)}</div>

            {/* Carved Oak Testament Divider */}
            <div className="testament-divider" aria-hidden="true" />

            {/* New Testament (Rows 3 & 4) */}
            <div className="testament-banner">
              <span className="testament-title">New Testament</span>
              <span className="testament-count" id="nt-count">
                {ntRemaining} of 27 on shelf
              </span>
            </div>
            <div id="nt-shelves">{ntRows.map(renderLibraryRow)}</div>
          </div>
        </section>

        {/* BOTTOM: Translation & Submit Controls */}
        <section className="card" aria-label="Version and submit">
          <form id="bible-form" onSubmit={handleSave}>
            <div className="controls-grid">
              <div className="field">
                <label htmlFor="version-select">Bible Translation</label>
                <select
                  id="version-select"
                  name="version"
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                >
                  {boot.versions.map((v) => (
                    <option key={v.code} value={v.code}>
                      {v.code} — {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="run-key">Run Key</label>
                <input
                  type="password"
                  id="run-key"
                  name="key"
                  placeholder="Enter RUN_KEY to save"
                  autoComplete="current-password"
                  required
                  value={runKey}
                  onChange={(e) => setRunKey(e.target.value)}
                />
              </div>
            </div>

            <div className="actions">
              <button
                type="submit"
                className="btn-primary"
                id="submit-btn"
                disabled={!boot.hasRunKey || busy !== null}
              >
                {busy === "save" ? "Saving..." : "Submit Changes"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                id="preview-btn"
                disabled={!boot.hasRunKey || busy !== null}
                onClick={handlePreview}
              >
                {busy === "preview" ? "Loading Preview..." : "Preview Next Chapter"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                id="webhook-btn"
                disabled={!boot.hasRunKey || !boot.hasWebhookSecret || busy !== null}
                title={
                  boot.hasWebhookSecret
                    ? "Register Telegram reaction webhook"
                    : "Set TELEGRAM_WEBHOOK_SECRET on Worker first"
                }
                onClick={handleSetupWebhook}
              >
                {busy === "webhook" ? "Registering..." : "Setup Reaction Webhook"}
              </button>
            </div>
          </form>

          {feedback && (
            <div
              id="feedback"
              className={
                "banner " +
                (feedback.kind === "ok"
                  ? "banner-ok"
                  : feedback.kind === "err"
                    ? "banner-err"
                    : "")
              }
              style={{ marginTop: 12 }}
            >
              {feedback.message}
            </div>
          )}

          {previewData && (
            <div id="preview-box" style={{ marginTop: 12 }}>
              {previewData.logs?.length > 0 && (
                <pre className="preview-log">{previewData.logs.join("\n")}</pre>
              )}
              {previewData.previews?.length > 0 ? (
                previewData.previews.map((p, idx) => (
                  <div key={idx}>
                    <h3 style={{ margin: "12px 0 6px", fontSize: "0.95rem" }}>{p.label}</h3>
                    {(p.messages || []).map((html, mi) => (
                      <div
                        key={mi}
                        className="preview-msg"
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                    ))}
                  </div>
                ))
              ) : (
                <div className="banner">Nothing queued to preview yet.</div>
              )}
            </div>
          )}
        </section>
      </div>

      <FlyingBookOverlay flights={flights} onComplete={handleFlightComplete} />
    </MotionConfig>
  );
}
