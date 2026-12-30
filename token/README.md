# Petals NFC token

The Petals logo as a 3D-printed hexagon: cream, with a raised gold center ringed in
black (without the ring it looked like a fried egg) and a
25 mm NTAG215 NFC tag sealed inside. Tapping a phone on it opens
a player's invite the first time; after that it simply opens Petals.

![mockup](out/token-mockup.png)

41.6 mm across the flats, 47.4 mm corner to corner, 5 mm thick (4 mm cream + 0.4 mm black ring + 0.6 mm gold).

## Build the model

```sh
python3 -m venv .venv
.venv/bin/pip install build123d matplotlib
PY=.venv/bin/python
$PY hex_token.py --hole    # out/token-hole.stl: ribbon hole in the top corner
$PY hex_token.py           # out/token.stl: no hole
$PY hex_token.py --back    # pocket open on the back instead (no tag pause)
$PY mockup.py              # out/token-mockup.png
```

All sizes are constants at the top of `hex_token.py`.

## Print (Bambu P1S, 0.2 mm layers, flat on the plate, no supports)

**Quickest:** open `out/petals-token.3mf` in Bambu Studio. It's the saved project, with
the model, the four AMS filaments, the tag pause and both color changes already set.
Check the AMS slots match (1 cream, 3 black, 4 gold), slice and print.

To set it up from the STL instead:

Load cream and gold/yellow PLA in the AMS, then in Bambu Studio's layer slider:

1. **Tag pause:** the pocket runs from 1.6 to 2.2 mm. Right-click the first layer that
   covers it (it prints from 2.2 to 2.4 mm, shown as **2.40**) → *Add pause*. When the
   printer pauses, peel the sticker's backing, press it flat into the pocket, and resume.
2. **Black ring:** right-click the layer shown as **4.20** → *Change filament* → black.
3. **Gold center:** right-click the layer shown as **4.60** → *Change filament* → gold.
   The AMS does both swaps on its own; only the tag pause needs you.

Keep metal away from the tag; PLA over it reads fine.

## The tag

Create an invite for the player (see the main README):

```sh
npm run invite -- --stage prod Bella
```

Write that link to the tag as an NDEF **URL** record with NFC Tools, and test that it
opens on your phone **without tapping Send code** (the invite only gets used once
someone signs in). **Don't lock the tag** if your address might change: an unlocked tag
can be rewritten.
