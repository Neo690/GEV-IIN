"""Genere l'icone Windows de l'outil (outils-pc/assets/Outil-Memoire-Reseau.ico).

Dessin vectoriel simple dans la palette de l'app : un ecran de controle
avec une courbe de latence bleue. Rendu en 4x puis reduit, pour rester net
a 16 px comme a 256 px.
"""

import os
import tempfile
from PIL import Image, ImageDraw

BG = (11, 18, 32, 255)        # #0B1220
FG = (230, 237, 247, 255)     # #E6EDF7
ACCENT = (59, 130, 246, 255)  # #3B82F6
SIZES = [16, 24, 32, 48, 64, 128, 256]
SUPERSAMPLE = 4
HERE = os.path.dirname(os.path.abspath(__file__))
TARGET = os.path.join(HERE, "assets", "Outil-Memoire-Reseau.ico")


def draw(size):
    s = size * SUPERSAMPLE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    def p(value):
        return value * s

    # Fond arrondi.
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=p(0.22), fill=BG)

    # Ecran.
    stroke = max(1, int(round(p(0.055))))
    d.rounded_rectangle(
        [p(0.17), p(0.20), p(0.83), p(0.60)],
        radius=p(0.05), outline=FG, width=stroke,
    )

    # Pied de l'ecran.
    d.line([p(0.50), p(0.60), p(0.50), p(0.74)], fill=FG, width=stroke)
    d.line([p(0.36), p(0.76), p(0.64), p(0.76)], fill=FG, width=stroke)

    # Courbe de latence.
    curve = [
        (0.23, 0.43), (0.34, 0.43), (0.41, 0.30),
        (0.48, 0.53), (0.55, 0.36), (0.62, 0.43), (0.78, 0.43),
    ]
    d.line([(p(x), p(y)) for x, y in curve],
           fill=ACCENT, width=stroke, joint="curve")

    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(os.path.dirname(TARGET), exist_ok=True)
    frames = [draw(size) for size in SIZES]
    frames[-1].save(TARGET, format="ICO", sizes=[(s, s) for s in SIZES],
                    append_images=frames[:-1])
    print("wrote", TARGET, os.path.getsize(TARGET), "octets")
    preview = os.path.join(tempfile.gettempdir(), "apercu-ico-256.png")
    frames[-1].save(preview)
    print("wrote", preview)


if __name__ == "__main__":
    main()
