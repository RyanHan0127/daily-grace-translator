import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { MotionConfig } from "motion/react";
import { ShelfBook3D, EmptyBookSlot } from "./components/ShelfBook3D.jsx";
import { FlyingBookOverlay } from "./components/FlyingBookOverlay.jsx";
import BlurText from "./components/BlurText.jsx";
import ShinyText from "./components/ShinyText.jsx";
import SpotlightCard from "./components/SpotlightCard.jsx";
import WarmTooltip, { WarmTooltipGroup } from "./components/WarmTooltip.jsx";
import Counter from "./components/Counter.jsx";
import GlideSelect from "./components/GlideSelect.jsx";
import FoldSend from "./components/FoldSend.jsx";
import SwipeToast from "./components/SwipeToast.jsx";
import Grainient from "./components/Grainient.jsx";
import SideRays from "./components/SideRays.jsx";

const DAY_TEA_COLORS = ["#faf4e8", "#f0e1c6", "#e0c195", "#c8955e", "#f5ead6"];
const NIGHT_TEA_COLORS = ["#14100d", "#241913", "#3a2518", "#1b2638", "#171318"];

function themeForHour(hour) {
  return hour >= 7 && hour < 18 ? "light" : "dark";
}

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
  const sectionMap = useMemo(
    () => new Map((boot.sections || []).map((s) => [s.id, s.label])),
    [boot.sections],
  );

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
  const [busy, setBusy] = useState(null); // "save" | "preview" | "deliver" | null
  const [toast, setToast] = useState(null); // { id, title, description, kind }
  const toastSeq = useRef(0);
  const [previewData, setPreviewData] = useState(null);

  // Adaptive local-time theme: 7:00 AM -> Light (Sunlight), 6:00 PM -> Dark (Moonlight)
  const [themePref, setThemePref] = useState("auto"); // "auto" | "light" | "dark"
  const [autoTheme, setAutoTheme] = useState(() => themeForHour(new Date().getHours()));
  const activeTheme = themePref === "auto" ? autoTheme : themePref;
  const isDark = activeTheme === "dark";

  useEffect(() => {
    const syncClock = () => setAutoTheme(themeForHour(new Date().getHours()));
    syncClock();
    const timer = setInterval(syncClock, 30_000);
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", syncClock);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
  }, [activeTheme]);

  const cycleThemePref = useCallback(() => {
    setThemePref((cur) => (cur === "auto" ? (autoTheme === "light" ? "dark" : "light") : cur === "dark" ? "light" : "auto"));
  }, [autoTheme]);

  const showToast = useCallback((title, description, kind = "ok") => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, title, description, kind });
  }, []);

  const versionOptions = useMemo(
    () => boot.versions.map((v) => ({ value: v.code, label: v.name, tag: v.code })),
    [boot.versions],
  );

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
  const [settlingOrder, setSettlingOrder] = useState(() => new Map());
  const settleTimerRef = useRef(null);

  useEffect(() => () => clearTimeout(settleTimerRef.current), []);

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
    const seenCodes = new Map();
    const stableKeyFor = (code) => {
      const n = seenCodes.get(code) || 0;
      seenCodes.set(code, n + 1);
      return n === 0 ? `shelf-${code}` : `shelf-${code}-${n}`;
    };
    const labelFor = (b) => {
      const sec = sectionMap.get(b.section);
      return sec ? `${b.name} · ${sec}` : b.name;
    };

    if (savedState.current && !pendingRemoveCurrent) {
      const b = bookMap.get(savedState.current.book);
      if (b) {
        items.push({
          key: stableKeyFor(b.code),
          kind: "current",
          book: b,
          foot: `Ch ${savedState.current.chapter}/${b.chapters}`,
          tooltipText: labelFor(b),
          tooltipBadge: `${b.chapters} ch`,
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
        key: stableKeyFor(b.code),
        kind: "saved",
        queueIndex: idx,
        book: b,
        foot: promoted ? `Ch 1/${b.chapters}` : `#${visibleSavedPos}`,
        tooltipText: labelFor(b),
        tooltipBadge: `${b.chapters} ch`,
        isCurrent: promoted,
        isPending: false,
        slipText: null,
      });
    });

    pendingBooks.forEach((code, idx) => {
      const b = bookMap.get(code);
      if (!b) return;
      items.push({
        key: stableKeyFor(b.code),
        kind: "pending",
        pendingIndex: idx,
        book: b,
        foot: `${b.chapters} ch`,
        tooltipText: labelFor(b),
        tooltipBadge: `${b.chapters} ch`,
        isCurrent: false,
        isPending: true,
        slipText: `+${idx + 1}`,
      });
    });

    return items;
  }, [savedState, pendingRemoveCurrent, pendingRemovals, pendingBooks, bookMap, sectionMap]);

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
      showToast("Passcode required", "Please enter passcode to save changes.", "err");
      return;
    }
    const newlySaved = [...pendingBooks];
    setBusy("save");
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({
          action: "save",
          key,
          version,
          books: newlySaved.join(","),
          removeIndices: [...pendingRemovals].join(","),
          removeCurrent: pendingRemoveCurrent ? "1" : "",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("Could not save", data.error || "Could not save changes.", "err");
        return;
      }

      const shouldAnimateSettle = newlySaved.length > 0 && !reducedMotionEnabled();

      if (shouldAnimateSettle) {
        const orderMap = new Map(newlySaved.map((code, idx) => [code, idx]));
        setSettlingOrder(orderMap);
      }

      setSavedState(data.state);
      setVersion(data.state.version);
      setPendingBooks([]);
      setPendingRemovals(new Set());
      setPendingRemoveCurrent(false);

      if (shouldAnimateSettle) {
        const settleDurationMs = 520 + Math.min((newlySaved.length - 1) * 60, 360);
        clearTimeout(settleTimerRef.current);
        await new Promise((resolve) => {
          settleTimerRef.current = setTimeout(resolve, settleDurationMs);
        });
        setSettlingOrder(new Map());
      }

      showToast("Bookshelf updated", "", "ok");
    } catch (err) {
      showToast("Network error", String(err.message || err), "err");
    } finally {
      setBusy(null);
    }
  };

  const handlePreview = async () => {
    const key = runKey.trim();
    if (!key) {
      showToast("Passcode required", "Please enter passcode to preview the next chapter.", "err");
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
        showToast("Preview failed", data.error || "Preview failed.", "err");
        return;
      }
      setPreviewData(data);
      showToast("Preview ready", "Nothing posted and chapter was not advanced.", "ok");
    } catch (err) {
      showToast("Preview failed", String(err.message || err), "err");
    } finally {
      setBusy(null);
    }
  };

  const handleDeliverNow = async () => {
    const key = runKey.trim();
    if (!key) {
      const msg = "Please enter passcode to send today's chapter.";
      showToast("Passcode required", msg, "err");
      throw new Error(msg);
    }
    setBusy("deliver");
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ action: "deliver", key }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || "Delivery failed.";
        const err = new Error(msg);
        err._toasted = true;
        showToast("Delivery failed", msg, "err");
        throw err;
      }
      if (data.state) setSavedState(data.state);
      showToast(
        data.delivered ? "Chapter delivered" : "Nothing sent",
        data.message || "Delivery completed.",
        "ok",
      );
    } catch (err) {
      if (!err._toasted) {
        showToast("Delivery failed", String(err.message || err), "err");
      }
      throw err;
    } finally {
      setBusy(null);
    }
  };

  const removedCount = pendingRemovals.size + (pendingRemoveCurrent ? 1 : 0);
  const keptQueued = savedState.queue.length - pendingRemovals.size;

  let nextChapterSummary = "No active book yet";
  if (savedState.current && !pendingRemoveCurrent) {
    const cur = bookMap.get(savedState.current.book);
    nextChapterSummary = `Next chapter: ${cur ? cur.name : savedState.current.book} ${savedState.current.chapter}`;
  } else {
    const firstKept = savedState.queue.find((_, idx) => !pendingRemovals.has(idx));
    if (firstKept) {
      const b = bookMap.get(firstKept);
      nextChapterSummary = `Next after save: ${b ? b.name : firstKept} 1`;
    }
  }
  const addingNames = pendingBooks.length
    ? pendingBooks.map((c, i) => `${i + 1}. ${bookMap.get(c)?.name || c}`).join(" → ")
    : "";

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
                      <WarmTooltip
                        key={book.code}
                        content={`${book.name} · ${sec.label}`}
                        shortcut={`${book.chapters} ch`}
                        side="top"
                        surfaceColor="#2b1e14"
                        inkColor="#fbf6ea"
                        size="sm"
                        radius={9}
                        gap={22}
                        disabled={hiddenLibraryCodes.has(book.code)}
                      >
                        <ShelfBook3D
                          book={book}
                          foot={`${book.chapters} ch`}
                          ariaLabel={`Add ${book.name} to reading bookshelf`}
                          titleAttr=""
                          enableLayout={false}
                          hiddenForFlight={hiddenLibraryCodes.has(book.code)}
                          justReturned={returnedCode === book.code}
                          onClick={handleSelectBook}
                          buttonRef={(node) => {
                            if (node) libraryRefs.current.set(book.code, node);
                            else libraryRefs.current.delete(book.code);
                          }}
                        />
                      </WarmTooltip>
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
      <WarmTooltipGroup delay={240} warmWindow={460} travel={260} lean={6}>
        {/* Calm Tea-Session Backdrop: Steeping Tea Watercolor (Grainient) + Window Sunlight/Moonlight (SideRays) */}
        <div className={`tea-atmosphere ${isDark ? "is-night" : "is-day"}`} aria-hidden="true">
          <Grainient
            className="tea-grainient"
            colors={isDark ? NIGHT_TEA_COLORS : DAY_TEA_COLORS}
            type="radial"
            angle={42}
            bands={1.4}
            speed={isDark ? 0.36 : 0.44}
            flow={0.85}
            scale={1.18}
            softness={1}
            silk={0.44}
            grainAmount={isDark ? 0.05 : 0.055}
            grainSize={1.35}
            grainAnimated={false}
            contrast={isDark ? 0.96 : 0.88}
            saturation={isDark ? 0.86 : 0.78}
            interactive
            stir={1.2}
            clickSwirl
            intro
            lightMode={false}
          />
          <SideRays
            className="tea-window-rays"
            rayColor1={isDark ? "#b8d2f6" : "#ffdb8a"}
            rayColor2={isDark ? "#e7c496" : "#fff6dc"}
            blend={isDark ? 0.28 : 0.46}
            origin="top-right"
            speed={isDark ? 0.65 : 0.85}
            intensity={isDark ? 1.5 : 1.65}
            spread={2.35}
            density={5.2}
            sharpness={0.34}
            tilt={-8}
            falloff={1.35}
            glow={isDark ? 0.9 : 1.0}
            saturation={isDark ? 0.9 : 1.0}
            dust={0.44}
            followMouse
            mouseInfluence={0.34}
            intro
            lightMode={false}
            opacity={isDark ? 0.78 : 0.74}
          />
        </div>

        <div className="wrap">
          <header>
            <div>
              <div className="eyebrow">
                <ShinyText
                  text="Under Father's Wings As One"
                  color={isDark ? "#d9aa56" : "#9a6f2a"}
                  shineColor={isDark ? "#fff0c4" : "#f7e2a8"}
                  speed={3.6}
                  delay={2.2}
                  shineWidth={34}
                  softness={0.85}
                />
              </div>
              <h1>
                <BlurText
                  text="Bible Reading Library"
                  trigger="load"
                  animateBy="words"
                  direction="top"
                  delay={95}
                  stepDuration={0.3}
                  blur={8}
                  distance={16}
                />
              </h1>
              <p className="subtitle">Bible Queue Manager</p>
            </div>
            <nav className="nav-links">
              <button
                type="button"
                id="theme-toggle"
                className="theme-pill"
                onClick={cycleThemePref}
                title="Adapts automatically at 7:00 AM (Sunlight) and 6:00 PM (Moonlight) local time — click to preview Day, Night, or Auto"
              >
                <span className="theme-pill-icon" aria-hidden="true">
                  {isDark ? "☾" : "☀"}
                </span>
                <span>
                  {themePref === "auto"
                    ? isDark
                      ? "Auto · Moonlight"
                      : "Auto · Sunlight"
                    : isDark
                      ? "Moonlight"
                      : "Sunlight"}
                </span>
              </button>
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
          <SpotlightCard
            className="card library-spotlight-card has-dropdown"
            theme={isDark ? "dark" : "light"}
            spotlightColor={isDark ? "#d6b06b" : "#b08338"}
            intensity={isDark ? 0.16 : 0.22}
            borderGlow={isDark ? 0.42 : 0.48}
            spotlightSize={360}
            aria-label="Reading bookshelf queue"
          >
            <div className="section-head">
              <h2 className="section-title">
                Reading Bookshelf
                <span className="pill pill-accent" id="version-pill">
                  <ShinyText
                    text={savedState.version}
                    color={isDark ? "#9ad3b7" : "#2c4c3e"}
                    shineColor={isDark ? "#e6f8ef" : "#8bb8a2"}
                    speed={2.8}
                    delay={3}
                    shineWidth={46}
                    trigger="hover"
                  />
                </span>
                {(pendingBooks.length > 0 || removedCount > 0) && (
                  <span className="pill pill-pending" id="pending-pill">
                    {pendingBooks.length > 0 && (
                      <span className="pill-counter-chunk">
                        +
                        <Counter
                          value={pendingBooks.length}
                          fontSize={12}
                          fontWeight={700}
                          fade={0.16}
                          duration={0.45}
                          intro={false}
                        />
                        {" to shelve"}
                      </span>
                    )}
                    {pendingBooks.length > 0 && removedCount > 0 && " · "}
                    {removedCount > 0 && (
                      <span className="pill-counter-chunk">
                        -
                        <Counter
                          value={removedCount}
                          fontSize={12}
                          fontWeight={700}
                          fade={0.16}
                          duration={0.45}
                          intro={false}
                        />
                        {" to remove"}
                      </span>
                    )}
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
                <span id="gate-text" className="gate-text-inline">
                  {awaiting.completed ? (
                    awaiting.overridden ? (
                      `Marked read (override): ${awaitingLabel} — next chapter ready at 5:30 PM.`
                    ) : (
                      <>
                        Both read {awaitingLabel}{" "}
                        <span className="gate-counter-group">
                          (
                          <Counter
                            value={awaitingReacted}
                            fontSize={13.5}
                            fontWeight={600}
                            fade={0.15}
                            duration={0.5}
                            intro={false}
                          />
                          /{boot.requiredReaders} reacted)
                        </span>{" "}
                        — next chapter ready at 5:30 PM.
                      </>
                    )
                  ) : (
                    <>
                      Waiting on {awaitingLabel}{" "}
                      <span className="gate-counter-group">
                        (
                        <Counter
                          value={awaitingReacted}
                          fontSize={13.5}
                          fontWeight={600}
                          fade={0.15}
                          duration={0.5}
                          intro={false}
                        />
                        /{boot.requiredReaders} reacted)
                      </span>{" "}
                      — next chapter held until both react in Telegram.
                    </>
                  )}
                </span>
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
                      <WarmTooltip
                        key={item.key}
                        content={item.tooltipText}
                        shortcut={item.tooltipBadge}
                        side="top"
                        surfaceColor="#2b1e14"
                        inkColor="#fbf6ea"
                        size="sm"
                        radius={9}
                        gap={item.isPending ? 36 : item.isCurrent ? 30 : 22}
                        disabled={hiddenQueueCodes.has(item.book.code)}
                      >
                        <ShelfBook3D
                          book={item.book}
                          foot={item.foot}
                          ariaLabel={`Return ${item.book.name} to Bible library`}
                          titleAttr=""
                          isCurrent={item.isCurrent}
                          isPending={item.isPending}
                          slipText={item.slipText}
                          settleOrder={settlingOrder.has(item.book.code) ? settlingOrder.get(item.book.code) : -1}
                          enableLayout
                          hiddenForFlight={hiddenQueueCodes.has(item.book.code)}
                          onClick={(_, el) => handleRemoveShelfItem(item, el)}
                          buttonRef={(node) => {
                            if (node) queueRefs.current.set(item.book.code, node);
                            else queueRefs.current.delete(item.book.code);
                          }}
                        />
                      </WarmTooltip>
                    ))
                  )}
                </div>
              </div>
              <div className="oak-plank" aria-hidden="true" />
            </div>

            <div className="queue-footer">
              <span id="queue-summary" className="queue-summary-inline">
                <span>{nextChapterSummary}</span>
                {removedCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="counter-phrase">
                      <Counter
                        value={removedCount}
                        fontSize={13.5}
                        fontWeight={600}
                        fade={0.16}
                        duration={0.5}
                        intro={false}
                      />
                      {" pending removal"}
                    </span>
                  </>
                )}
                {addingNames && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Adding: {addingNames}</span>
                  </>
                )}
              </span>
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

            <div className="shelf-controls-divider" />

            <form id="bible-form" onSubmit={handleSave}>
              <div className="controls-grid">
                <div className="field">
                  <label htmlFor="version-select">Bible Translation</label>
                  <input type="hidden" name="version" value={version} />
                  <GlideSelect
                    className="library-glide-select"
                    options={versionOptions}
                    value={version}
                    onChange={setVersion}
                    placeholder="Choose translation"
                    ariaLabel="Bible Translation"
                    surfaceColor={isDark ? "#231a13" : "#fffdf8"}
                    highlightColor={isDark ? "#38291d" : "#f3e6cf"}
                    textColor={isDark ? "#f4ebdc" : "#241b13"}
                    accentColor={isDark ? "#8dd0b0" : "#2c4c3e"}
                    size="md"
                    radius={8}
                    menuWidth={340}
                  />
                </div>
                <div className="field">
                  <label htmlFor="run-key">Passcode</label>
                  <input
                    type="password"
                    id="run-key"
                    name="key"
                    placeholder="Enter passcode to save"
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
                <FoldSend
                  className="library-fold-send"
                  onSend={handleDeliverNow}
                  label="Send Today's Chapter"
                  pendingLabel="Sending..."
                  successLabel="Delivered!"
                  retryLabel="Try again"
                  background={isDark ? "#6b482c" : "#4a3220"}
                  color="#fbf6ea"
                  successColor="#9ae0be"
                  errorColor="#f3a69c"
                  width={196}
                  height={40}
                  radius={8}
                  disabled={!boot.hasRunKey || !boot.hasBibleChat || (busy !== null && busy !== "deliver")}
                />
              </div>
            </form>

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
          </SpotlightCard>

          {/* BOTTOM: Unified 4-Row Oak Bible Library Bookcase (Top 2 = OT, Bottom 2 = NT) */}
          <SpotlightCard
            className="card bookcase-card library-spotlight-card"
            theme={isDark ? "dark" : "light"}
            spotlightColor={isDark ? "#c8b38a" : "#b08338"}
            intensity={isDark ? 0.14 : 0.18}
            borderGlow={isDark ? 0.36 : 0.42}
            spotlightSize={420}
            aria-label="Complete Bible library bookcase"
          >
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
                  <Counter
                    value={otRemaining}
                    fontSize={12.5}
                    fontWeight={600}
                    fade={0.16}
                    duration={0.45}
                    intro={false}
                  />
                  {" of 39 on shelf"}
                </span>
              </div>
              <div id="ot-shelves">{otRows.map(renderLibraryRow)}</div>

              {/* Carved Oak Testament Divider */}
              <div className="testament-divider" aria-hidden="true" />

              {/* New Testament (Rows 3 & 4) */}
              <div className="testament-banner">
                <span className="testament-title">New Testament</span>
                <span className="testament-count" id="nt-count">
                  <Counter
                    value={ntRemaining}
                    fontSize={12.5}
                    fontWeight={600}
                    fade={0.16}
                    duration={0.45}
                    intro={false}
                  />
                  {" of 27 on shelf"}
                </span>
              </div>
              <div id="nt-shelves">{ntRows.map(renderLibraryRow)}</div>
            </div>
          </SpotlightCard>
        </div>

        <FlyingBookOverlay flights={flights} onComplete={handleFlightComplete} />

        {toast && (
          <SwipeToast
            key={toast.id}
            title={toast.title}
            description={toast.description}
            open
            onClose={() => setToast(null)}
            background={toast.kind === "err" ? "#4e211c" : "#243b30"}
            color="#fbf8f1"
            fuseColor={toast.kind === "err" ? "#e5897d" : "#d8ab54"}
            width={380}
            radius={11}
            duration={5200}
            closeButton
          />
        )}
      </WarmTooltipGroup>
    </MotionConfig>
  );
}
