#!/usr/bin/env python3
"""App-Symbole fürs Handy (Startbildschirm) aus dem Logo des Ladens.

Schreibt nach img/app/:
  symbol-192.png            192 x 192   (Manifest, "any")
  symbol-512.png            512 x 512   (Manifest, "any")
  symbol-512-maskable.png   512 x 512   (Manifest, "maskable": Logo in der sicheren Mitte, Android schneidet rund/eckig zu)
  apple-touch-icon.png      180 x 180   (iPhone/iPad, ohne Transparenz)

Quelle ist stammdaten.json:
  seo.logo          Pfad des Logos (PNG mit Transparenz), z. B. "img/logo.png" (ATAS: keins, der Kopf der Seite ist Text)
  seo.symbol_grund  Farbe aus "palette" für den Hintergrund, z. B. "schrift" (dunkel, für ein
                    helles Logo) oder "flaeche" (hell, für ein dunkles Logo)
Fehlt das Logo, steht der Anfangsbuchstabe des Ladens (name_kurz) in palette.auf_akzent auf
palette.akzent.

Aufruf (braucht Pillow):  ~/.venvs/belege/bin/python app-symbole.py
Danach node seo-einsetzen.js, damit Manifest und <link>-Zeilen die Symbole führen.
Nicht ausgeliefert (steht nicht auf der Erlaubt-Liste der Pages), nur die PNGs in img/app/.
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

WURZEL = os.path.dirname(os.path.abspath(__file__))
ZIEL = os.path.join(WURZEL, 'img', 'app')
# Größe, Anteil der Kante, den das Logo höchstens einnimmt, Dateiname
SYMBOLE = [
    (192, 0.80, 'symbol-192.png'),
    (512, 0.80, 'symbol-512.png'),
    (512, 0.60, 'symbol-512-maskable.png'),   # sichere Zone: Kreis mit 80 % Durchmesser
    (180, 0.76, 'apple-touch-icon.png'),
]
SCHRIFTEN = ['/System/Library/Fonts/Supplemental/Georgia Bold.ttf', '/System/Library/Fonts/Supplemental/Georgia.ttf',
             '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf']


def farbe(hexwert):
    h = hexwert.lstrip('#')
    if len(h) != 6:
        raise ValueError(f'Farbe {hexwert!r} ist kein #RRGGBB')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def logo_symbol(logo, groesse, anteil, grund):
    bild = Image.new('RGBA', (groesse, groesse), grund)
    rand = logo.getbbox()                     # durchsichtigen Rand abschneiden
    l = logo.crop(rand) if rand else logo
    platz = groesse * anteil
    if anteil <= 0.6:                         # maskable: die Diagonale muss in den Kreis passen
        diag = (l.width ** 2 + l.height ** 2) ** 0.5
        mass = platz / max(l.width, l.height) if diag == 0 else min(platz / max(l.width, l.height), groesse * 0.8 / diag)
    else:
        mass = platz / max(l.width, l.height)
    neu = l.resize((max(1, round(l.width * mass)), max(1, round(l.height * mass))), Image.LANCZOS)
    bild.alpha_composite(neu, ((groesse - neu.width) // 2, (groesse - neu.height) // 2))
    return bild


def buchstaben_symbol(zeichen, groesse, anteil, grund, schrift_farbe):
    bild = Image.new('RGBA', (groesse, groesse), grund)
    zeichnen = ImageDraw.Draw(bild)
    hoehe = int(groesse * anteil * 0.8)
    schrift = None
    for pfad in SCHRIFTEN:
        if os.path.exists(pfad):
            schrift = ImageFont.truetype(pfad, hoehe)
            break
    if schrift is None:
        schrift = ImageFont.load_default(size=hoehe)
    zeichnen.text((groesse / 2, groesse / 2), zeichen, font=schrift, fill=schrift_farbe, anchor='mm')
    return bild


def main():
    stamm = json.load(open(os.path.join(WURZEL, 'stammdaten.json'), encoding='utf-8'))
    p = stamm.get('palette') or {}
    seo = stamm.get('seo') or {}
    os.makedirs(ZIEL, exist_ok=True)
    logo_pfad = seo.get('logo') or ''
    logo = None
    if logo_pfad and not logo_pfad.startswith('FEHLT_') and os.path.exists(os.path.join(WURZEL, logo_pfad)):
        logo = Image.open(os.path.join(WURZEL, logo_pfad)).convert('RGBA')
    if logo is not None:
        grund = farbe(p.get(seo.get('symbol_grund') or 'akzent') or stamm.get('farbe'))
        print(f'Logo {logo_pfad} auf palette.{seo.get("symbol_grund") or "akzent"}')
    else:
        grund = farbe(p.get('akzent') or stamm.get('farbe'))
        zeichen = (stamm.get('name_kurz') or stamm.get('name_lang') or '?').strip()[:1].upper()
        print(f'Kein Logo: Buchstabe {zeichen!r} auf palette.akzent')
    for groesse, anteil, datei in SYMBOLE:
        if logo is not None:
            bild = logo_symbol(logo, groesse, anteil, grund)
        else:
            bild = buchstaben_symbol(zeichen, groesse, anteil, grund, farbe(p.get('auf_akzent') or '#ffffff'))
        bild.convert('RGB').save(os.path.join(ZIEL, datei), optimize=True)   # ohne Transparenz (iPhone macht sie schwarz)
        print(f'  img/app/{datei}  {groesse} x {groesse}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
