import os, math
from PIL import Image, ImageDraw

BASE = "android-outil-memoire/app/src/main/res"
SIZES = {
    "ldpi": 36,
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}
BG = (20, 30, 51, 255)        # #141E33
CARD = (26, 36, 55, 255)      # #1A2437
ACCENT = (59, 130, 246, 255)  # #3B82F6
FG = (230, 237, 247, 255)     # #E6EDF7


def draw_ring(d, cx, cy, r, outline, width):
    d.ellipse([cx - r, cy - r, cx + r, cy + r],
              outline=outline, width=max(1, int(width)))


def launcher_base(size):
    img = Image.new("RGBA", (size, size), BG)
    d = ImageDraw.Draw(img)

    cx = size / 2
    cy = size / 2

    pad = max(3, size * 0.10)
    radius = (size / 2) - pad

    # subtle darker inner tile
    d.rounded_rectangle(
        [pad - 1, pad - 1, size - pad + 1, size - pad + 1],
        radius=int(radius),
        fill=CARD,
    )

    # network arcs outside the core
    arc_r1 = radius * 1.30
    arc_r2 = radius * 1.14
    for arc_r, start, end in [(arc_r1, 200, 340), (arc_r2, 208, 332)]:
        d.arc(
            [cx - arc_r, cy - arc_r, cx + arc_r, cy + arc_r],
            start, end,
            fill=FG,
            width=max(1, int(size * 0.05)),
        )

    # three connectivity dots
    dot_r = max(1.5, size * 0.055)
    for angle in (90, 210, 330):
        x = cx + radius * 0.92 * math.cos(math.radians(angle))
        y = cy + radius * 0.92 * math.sin(math.radians(angle))
        d.ellipse([x - dot_r, y - dot_r, x + dot_r, y + dot_r], fill=ACCENT)

    # central "memory" dot
    core_r = max(3, size * 0.10)
    d.ellipse([cx - core_r, cy - core_r, cx + core_r, cy + core_r], fill=FG)

    return img


def launcher_round(size):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size, size], fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(launcher_base(size), mask=mask)
    return out


def main():
    for name, size in SIZES.items():
        dirpath = os.path.join(BASE, f"mipmap-{name}")
        os.makedirs(dirpath, exist_ok=True)

        launcher_base(size).save(os.path.join(dirpath, "ic_launcher.png"))
        launcher_round(size).save(os.path.join(dirpath, "ic_launcher_round.png"))

        print(f"wrote {dirpath}/ic_launcher.png     {size}x{size}")
        print(f"wrote {dirpath}/ic_launcher_round.png {size}x{size}")
    print("DONE")


if __name__ == "__main__":
    main()
