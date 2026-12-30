"""WCAG 2.2 contrast of the Ledger colors, against the surfaces they sit on.

The colors are read from frontend/src/index.css, so this checks what the app uses. system.md lists
the same pairs. Run: python3 docs/design/contrast.py. It exits with 1 if any pair is below its
minimum, or if a color it checks is missing from index.css.
"""

import re
from pathlib import Path

INDEX_CSS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "index.css"


def read_colors(css):
    """The hex custom properties of the first :root block, then of the dark one on top of them."""
    def props(block):
        return dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;", block))

    light = props(re.search(r":root\s*{(.*?)}", css, re.S).group(1))
    dark_block = re.search(r"prefers-color-scheme:\s*dark\)\s*{\s*:root\s*{(.*?)}", css, re.S)
    return {"light": light, "dark": {**light, **props(dark_block.group(1))}}


def lum(hex_):
    r, g, b = (int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5))
    def ch(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)

def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)

THEMES = read_colors(INDEX_CSS.read_text())

CHECKS = [
    # (foreground, background, minimum, what)
    ("text", "surface", 4.5, "body text"), ("text", "bg", 4.5, "body text on page"),
    ("muted", "surface", 4.5, "secondary text"), ("muted", "bg", 4.5, "secondary text on page"),
    ("muted", "raised", 4.5, "secondary text on raised"),
    ("accent-text", "surface", 4.5, "links and accent text"), ("accent-text", "bg", 4.5, "links on page"),
    ("on-accent", "accent", 4.5, "primary button label, chosen filter's name, count and mark"),
    ("on-accent", "loss-fill", 4.5, "delete in a confirmation, over-the-max label"),
    ("profit", "surface", 4.5, "profit figures"), ("loss", "surface", 4.5, "loss figures"),
    ("warning", "surface", 4.5, "overdue text"), ("warning", "warning-bg", 4.5, "overdue on its band"),
    ("loss", "loss-bg", 4.5, "loss on its band"), ("profit", "profit-bg", 4.5, "profit on its band"),
    ("control", "surface", 3.0, "field and button borders"), ("control", "bg", 3.0, "borders on page"),
    ("accent", "surface", 3.0, "focus ring and selected marks"), ("accent-text", "raised", 4.5, "accent on raised"),
    ("text", "warning-bg", 4.5, "words on the warning band"), ("warning", "bg", 3.0, "edge of the warning band"),
    ("text", "raised", 4.5, "total row"),
]

STAGES = ("bidding", "bought", "shipping", "repair", "listed", "sold", "lost")

if __name__ == "__main__":
    failed = False
    for theme, c in THEMES.items():
        print(f"## {theme}")
        for fg, bg, minimum, what in CHECKS:
            if fg not in c or bg not in c:
                failed = True
                print(f"MISSING --{fg if fg not in c else bg} in {INDEX_CSS.name}")
                continue
            r = ratio(c[fg], c[bg])
            ok = r >= minimum
            failed |= not ok
            print(f"{'ok ' if ok else 'LOW'} {fg:12} {c[fg]} on {bg:10} {c[bg]}  {r:5.2f} (>= {minimum}) {what}")
        surface = c["surface"]
        for stage in STAGES:
            color = c.get(f"stage-{stage}")
            if color is None:
                failed = True
                print(f"MISSING --stage-{stage} in {INDEX_CSS.name}")
                continue
            r = ratio(color, surface)
            failed |= r < 3
            print(f"{'ok ' if r >= 3 else 'LOW'} stage {stage:8} {color} on {surface}  {r:5.2f} (>= 3.0) stage mark")
    raise SystemExit(1 if failed else 0)
