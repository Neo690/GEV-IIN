import os, math
from PIL import Image, ImageDraw

PROJECT_ROOT = os.environ.get("PROJECT_ROOT", "/c/Users/aveng/.freebuff/worktrees/f3458eb3/b41779c4dad10986c6ec623edadbbb2e99b902e73d09e308")
BASE = os.path.join(PROJECT_ROOT, "android-outil-memoire/app/src/main/res")
SIZES = {
    "ldpi": 36,
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}
BG = (20, 30, 51, 255)
ACCENT = (59, 130, 246, 255)
FG = (230, 237, 247, 255)


def ring(d, cx, cy, r, fill=None, outline=None, width=1):
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill, outline=outline, width=width)


def launcher_base(size):
    img = Image.new("RGBA", (size, size), BG)
    d = ImageDraw.Draw(img)
    cx = size / 2
    cy = size / 2
    r = size * 0.42
    ring(d, cx, cy, r, outline=FG, width=max(2, size * 0.045))
    ring(d, cx, cy, r * 0.46, outline=ACCENT, width=max(2, size * 0.05))
    d.ellipse([cx - max(3, size * 0.08), cy - max(3, size * 0.08),
              cx + max(3, size * 0.08), cy + max(3, size * 0.08)], fill=FG)
    arc_r = r * 1.35
    bbox = [cx - arc_r, cy - arc_r, cx + arc_r, cy + arc_r]
    d.arc(bbox, 200, 340, fill=FG, width=max(2, size * 0.05))
    arc_r2 = r * 1.18
    bbox2 = [cx - arc_r2, cy - arc_r2, cx + arc_r2, cy + arc_r2]
    d.arc(bbox2, 210, 330, fill=FG, width=max(2, size * 0.05))
    for angle in (90, 210, 330):
        x = cx + r * 0.92 * math.cos(math.radians(angle))
        y = cy + r * 0.92 * math.sin(math.radians(angle))
        d.ellipse([x - max(2, size * 0.05), y - max(2, size * 0.05),
                   x + max(2, size * 0.05), y + max(2, size * 0.05)], fill=ACCENT)
    return img


def launcher_round(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size, size], fill=255)
    img.paste(launcher_base(size), mask=mask)
    return img


def main():
    for name, size in SIZES.items():
        dirpath = os.path.join(BASE, f"mipmap-{name}")
        os.makedirs(dirpath, exist_ok=True)
        launcher_base(size).save(os.path.join(dirpath, "ic_launcher.png"))
        launcher_round(size).save(os.path.join(dirpath, "ic_launcher_round.png"))
        print(f"wrote {dirpath}/ic_launcher.png {size}x{size}")
        print(f"wrote {dirpath}/ic_launcher_round.png {size}x{size}")
    print("DONE")


if __name__ == "__main__":
    main()
