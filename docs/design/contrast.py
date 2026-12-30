"""WCAG 2.2 contrast of the Ledger colors in system.md, against the surfaces they sit on.

Run: python3 docs/design/contrast.py. It exits with 1 if any pair is below its minimum.
"""

def lum(hex_):
    r, g, b = (int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5))
    def ch(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)

def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)

THEMES = {
    "light": {
        "bg": "#f4f5f6", "surface": "#ffffff", "raised": "#eceef0",
        "text": "#16191d", "muted": "#545e69", "hairline": "#dfe3e7", "control": "#7d8792",
        "accent": "#0d6470", "on-accent": "#ffffff", "accent-text": "#0d6470",
        "profit": "#17703a", "loss": "#b3261e", "warning": "#8f5200",
        "warning-bg": "#fff4e0", "loss-bg": "#fdecea", "profit-bg": "#e8f5ec",
    },
    "dark": {
        "bg": "#0f1114", "surface": "#171a1e", "raised": "#20252a",
        "text": "#ebeef1", "muted": "#a1aab4", "hairline": "#2b3138", "control": "#77818c",
        "accent": "#137d8a", "on-accent": "#ffffff", "accent-text": "#6fcfd9",
        "profit": "#5fd08b", "loss": "#ff8f86", "warning": "#f0b44c",
        "warning-bg": "#33270f", "loss-bg": "#3a1715", "profit-bg": "#10301d",
    },
}

CHECKS = [
    # (foreground, background, minimum, what)
    ("text", "surface", 4.5, "body text"), ("text", "bg", 4.5, "body text on page"),
    ("muted", "surface", 4.5, "secondary text"), ("muted", "bg", 4.5, "secondary text on page"),
    ("muted", "raised", 4.5, "secondary text on raised"),
    ("accent-text", "surface", 4.5, "links and accent text"), ("accent-text", "bg", 4.5, "links on page"),
    ("on-accent", "accent", 4.5, "primary button label"),
    ("profit", "surface", 4.5, "profit figures"), ("loss", "surface", 4.5, "loss figures"),
    ("warning", "surface", 4.5, "overdue text"), ("warning", "warning-bg", 4.5, "overdue on its band"),
    ("loss", "loss-bg", 4.5, "loss on its band"), ("profit", "profit-bg", 4.5, "profit on its band"),
    ("control", "surface", 3.0, "field and button borders"), ("control", "bg", 3.0, "borders on page"),
    ("accent", "surface", 3.0, "focus ring and selected marks"), ("accent-text", "raised", 4.5, "accent on raised"),
]

STAGES = {
    "light": ("#ffffff", {"bidding": "#7a4fb5", "bought": "#2f64c2", "shipping": "#13809a",
                          "repair": "#b86a0e", "listed": "#5d7f12", "sold": "#17703a",
                          "lost": "#7d8792"}),
    "dark": ("#171a1e", {"bidding": "#b28be8", "bought": "#7fa7f0", "shipping": "#5cc3d6",
                         "repair": "#e9a24f", "listed": "#a7c95a", "sold": "#5fd08b",
                         "lost": "#8b95a0"}),
}

if __name__ == "__main__":
    failed = False
    for theme, c in THEMES.items():
        print(f"## {theme}")
        for fg, bg, minimum, what in CHECKS:
            r = ratio(c[fg], c[bg])
            ok = r >= minimum
            failed |= not ok
            print(f"{'ok ' if ok else 'LOW'} {fg:12} {c[fg]} on {bg:10} {c[bg]}  {r:5.2f} (>= {minimum}) {what}")
        surface, marks = STAGES[theme]
        for stage, color in marks.items():
            r = ratio(color, surface)
            failed |= r < 3
            print(f"{'ok ' if r >= 3 else 'LOW'} stage {stage:8} {color} on {surface}  {r:5.2f} (>= 3.0) stage mark")
    raise SystemExit(1 if failed else 0)
