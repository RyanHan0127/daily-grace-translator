"""Checks on the block-marker round trip. Run: python3 tests/test_markers.py

No framework and no dependencies, to match the rest of the repo. These exist
because the function they cover is the kind that looks obviously correct and
is not: the first version of it passed every case below except one, and that
one was the whole reason the code was written -- it split on markers, kept the
count right, and then left the model's invented blank line sitting inside the
block for the next blank-line split downstream to find.
"""

import sys
from pathlib import Path

# The modules under test live one folder up, in local/.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import translate

SOURCE = "\n\n".join([
    "Hebrews 10:22",
    "let us draw near with a true heart",
    "Nov 6, 2026",
    "Drawing Near With Confidence",
    "The blood of Jesus has **already** cleansed you.",
    "You do not need to wait until you feel worthy.",
    "---Joseph Prince, *Grace Revolution*",
])

ok = fails = 0


def check(name, got, want):
    global ok, fails
    if got == want:
        ok += 1
        print(f"  PASS  {name}")
    else:
        fails += 1
        print(f"  FAIL  {name}")
        print(f"        got  {got!r}")
        print(f"        want {want!r}")


marked, count = translate.mark_blocks(SOURCE)
perfect = "\n\n".join(f"[[{i}]]\nRU{i}" for i in range(1, count + 1))
every_block = "\n\n".join(f"RU{i}" for i in range(1, count + 1))

print(f"{count} source blocks")

check("a well-behaved reply rebuilds in order",
      translate.unmark_blocks(perfect, count), every_block)

# The failure this code exists to prevent, in both the directions it was seen
# in the wild: 5 Nov came back a paragraph long, 6 Nov a paragraph short.
split_inside = perfect.replace("RU5", "RU5 first half\n\nRU5 second half")
downstream = [b for b in (translate.unmark_blocks(split_inside, count) or "").split("\n\n")
              if b.strip()]
check("an invented blank line does not change the downstream count",
      len(downstream), count)
check("the two halves come back as one paragraph",
      downstream[4] if len(downstream) > 4 else None,
      "RU5 first half RU5 second half")

check("a dropped marker is detected rather than papered over",
      translate.unmark_blocks(perfect.replace("[[4]]\nRU4", "RU4"), count), None)
check("a reply with no markers falls back",
      translate.unmark_blocks("just some prose\n\nand more", count), None)
check("a repeated marker falls back",
      translate.unmark_blocks(perfect.replace("[[6]]", "[[5]]"), count), None)
check("an empty block falls back",
      translate.unmark_blocks(perfect.replace("RU3", ""), count), None)

check("preamble before the first marker is discarded",
      translate.unmark_blocks("Here is the translation:\n\n" + perfect, count),
      every_block)

lines = perfect.split("\n\n")
check("out-of-order markers are put back in order",
      translate.unmark_blocks("\n\n".join([lines[0], lines[2], lines[1]] + lines[3:]), count),
      every_block)

# A marker is a whole line. Something that merely looks like one mid-sentence
# is text, and must survive -- the alternative is quietly eating a word.
check("an inline look-alike is treated as text, not structure",
      translate.unmark_blocks(perfect.replace("RU2", "see note [[2]] here"), count),
      "\n\n".join("see note [[2]] here" if i == 2 else f"RU{i}"
                  for i in range(1, count + 1)))

check("strip_markers cleans the fallback path and closes the gaps",
      translate.strip_markers("[[1]]\nalpha\n\n[[2]]\nbeta"), "alpha\n\nbeta")

print()
print(f"{ok} passed, {fails} failed")
sys.exit(1 if fails else 0)
