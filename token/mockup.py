"""Top-view color mockup of the token, drawn from hex_token.py's dimensions.

    ../../mixtape/.venv/bin/python mockup.py     # out/token-mockup.png
"""

import math

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Circle, Polygon

import hex_token as t

CREAM, GOLD, INK = "#fdf9ec", "#ffbf00", "#232323"


def hex_points(r):
    return [(r * math.cos(math.radians(90 + 60 * i)), r * math.sin(math.radians(90 + 60 * i))) for i in range(6)]


fig, ax = plt.subplots(figsize=(5, 5), dpi=200)
fig.patch.set_facecolor("#3a3a3a")
ax.set_facecolor("#3a3a3a")
ax.add_patch(Polygon(hex_points(t.OUTER_R), closed=True, fc=CREAM, ec=INK, lw=2.5, joinstyle="round"))
ax.add_patch(Polygon(hex_points(t.RING_R), closed=True, fc=INK, ec=INK, lw=1, joinstyle="round"))
ax.add_patch(Polygon(hex_points(t.INNER_R), closed=True, fc=GOLD, ec=GOLD, lw=0.5, joinstyle="round"))
ax.add_patch(Circle((0, t.OUTER_R - t.HOLE_FROM_CORNER), t.HOLE_D / 2, fc="#3a3a3a", ec=INK, lw=1.5))
ax.add_patch(Circle((0, 0), (t.TAG_D + t.TAG_CLEARANCE) / 2, fc="none", ec="#b9b2a0", lw=1, ls=(0, (3, 3))))
ax.text(0, -t.OUTER_R - 4, f"{2 * t.OUTER_R * math.cos(math.radians(30)):.1f} mm across the flats · "
        f"{t.BODY_T + t.RING_T + t.INNER_T:.0f} mm thick · dashed: NFC tag inside", ha="center", color="#ddd", fontsize=7)
ax.set_xlim(-30, 30)
ax.set_ylim(-31, 29)
ax.set_aspect("equal")
ax.axis("off")
fig.savefig("out/token-mockup.png", bbox_inches="tight", facecolor=fig.get_facecolor())
print("wrote out/token-mockup.png")
