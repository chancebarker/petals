"""Petals NFC token: the game's logo as a hexagon, with an NFC tag sealed inside.

A cream hexagon with a raised gold hexagon in the middle, ringed in black like the app icon. Tap a
phone on it to open the link written to the tag (an invite, then the game).

    python hex_token.py            # out/token.stl (+ .step)
    python hex_token.py --hole     # ribbon hole in the top corner
    python hex_token.py --back     # open pocket on the back, no pause

Needs build123d (see README.md). All sizes in mm; tune below.
Print notes are in README.md next to this file.
"""

import argparse
from pathlib import Path

from build123d import Align, Axis, Cylinder, Plane, Pos, RegularPolygon, export_step, export_stl, extrude, fillet

# Outer hexagon (pointy top, like the logo)
OUTER_R = 24.0  # centre to corner: 48 mm corner to corner, 41.6 mm flat to flat
OUTER_CORNER_R = 2.0  # rounds the six corners
BODY_T = 4.0  # cream part: 20 layers at 0.2
EDGE_FILLET = 0.6  # softens the top and bottom edges

# Raised center, in two steps so a black ring outlines the gold (like the app icon):
RING_R = 13.0  # black hexagon, 1.5 mm wider than the gold on every side
RING_CORNER_R = 1.3
RING_T = 0.4  # 2 layers at 0.2, black
INNER_R = 11.5  # gold hexagon on top (logo proportions: about half the outer size)
INNER_CORNER_R = 1.0
INNER_T = 0.6  # 3 layers at 0.2, gold

# NFC tag: 25 mm NTAG215 sticker, same as the mixtape cassette
TAG_D = 25.0
TAG_CLEARANCE = 0.8
POCKET_DEPTH = 0.6
POCKET_TOP = 2.2  # sealed mode: pocket ceiling, a multiple of the layer height

# Optional ribbon hole near the top corner
HOLE_D = 3.5
HOLE_FROM_CORNER = 5.5


def hexagon(radius, height, corner_r, z=0.0):
    """A pointy-top hexagonal prism standing on z, with rounded vertical corners."""
    prism = Plane.XY.offset(z) * extrude(RegularPolygon(radius, 6, rotation=30), height)
    return fillet(prism.edges().filter_by(Axis.Z), corner_r)


def build(back_pocket=False, hole=False):
    body = hexagon(OUTER_R, BODY_T, OUTER_CORNER_R)
    body = fillet(body.edges().group_by(Axis.Z)[0] + body.edges().group_by(Axis.Z)[-1], EDGE_FILLET)
    body += hexagon(RING_R, RING_T, RING_CORNER_R, z=BODY_T)
    body += hexagon(INNER_R, INNER_T, INNER_CORNER_R, z=BODY_T + RING_T)

    if hole:
        body -= Pos(0, OUTER_R - HOLE_FROM_CORNER, 0) * Cylinder(
            HOLE_D / 2, BODY_T + 1, align=(Align.CENTER, Align.CENTER, Align.MIN)
        )

    pocket_r = (TAG_D + TAG_CLEARANCE) / 2
    pocket_z = -0.01 if back_pocket else POCKET_TOP - POCKET_DEPTH
    body -= Pos(0, 0, pocket_z) * Cylinder(pocket_r, POCKET_DEPTH + 0.01, align=(Align.CENTER, Align.CENTER, Align.MIN))
    return body


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--back", action="store_true", help="open pocket on the back, no mid-print pause")
    p.add_argument("--hole", action="store_true", help="ribbon hole in the top corner")
    p.add_argument("--out", default="out")
    a = p.parse_args()

    part = build(a.back, a.hole)
    name = "token" + ("-back" if a.back else "") + ("-hole" if a.hole else "")
    out = Path(a.out)
    out.mkdir(exist_ok=True)
    export_stl(part, str(out / f"{name}.stl"), tolerance=0.01, angular_tolerance=0.1)
    export_step(part, str(out / f"{name}.step"))
    bb = part.bounding_box()
    print(f"{name}: {bb.size.X:.1f} x {bb.size.Y:.1f} x {bb.size.Z:.1f} mm, volume {part.volume:.0f} mm^3")


if __name__ == "__main__":
    main()
