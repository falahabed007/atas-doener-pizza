# Bilder des Erscheinungsbilds (Dezember 2026)

Gilt für `img/kategorien/` und `img/design/`.

| Datei | Herkunft |
|---|---|
| `img/kategorien/<kategorie-id>.webp` (17 Dateien, eine je Kategorie der Karte, je 1600 × 686) | am 08.12.2026 mit Higgsfield (GPT Image 2.6, 21:9, 2K, Qualität hoch) neu erzeugt, ohne Bildvorlage, nur nach Beschreibung des Gerichts laut Karte. Ein Stil für alle: dunkler Stein, bordeauxrote Serviette, keine Marken, keine Schrift. Originale (2688 × 1152 PNG) nicht im Repo. `pizzabroetchen.webp` ist die zweite Fassung (Auftrag `836900ae`), die erste (`576cea1e`) zeigte Schinkenwürfel und wird nicht benutzt. |
| `img/design/titel-doenerspiess.webp` (1920 × 1086) und `img/design/titel-doenerspiess-960.webp` (960 × 543) | am 08.12.2026 mit Higgsfield (GPT Image 2.6, 16:9, 2K) neu erzeugt. Motiv wie auf der Titelseite der gedruckten Karte: Dönerspieß, ein Messer schneidet. Auftrag `4f87d5b9`. |
| `img/design/titel-doenerspiess-1200.jpg` (1200 × 630) | am 08.12.2026 aus `titel-doenerspiess.webp` geschnitten, kein neues Bild. Vorschaubild für Google und Link-Vorschauen (`seo.bild` in `stammdaten.json`). Das Kennzeichen „KI-Beispielbild“ steht fest im Bild unten rechts, weil dort kein Text der Seite danebensteht. |
| `img/logo.png` (Creme) und `img/logo-bordeaux.png` (Bordeaux), je 723 × 441 | von der Titelseite der gedruckten Karte (`ATAS.pdf`, Seite 1) freigestellt, kein neues Bild |

## Higgsfield-Aufträge der Kategoriebilder

| Kategorie | Auftrag |
|---|---|
| mittagsangebote | `7accea41-887c-478c-940e-fb06e42f005c` |
| kids | `a1d58bc0-7581-44b4-b7a2-1b62efa1ce29` |
| taschen | `74593407-9b9d-4fbd-b8f8-db19d7917113` |
| dueruem | `dd7cf904-e1f3-405a-907f-e31b977a1dbb` |
| teller | `86f36a9d-68f9-443d-aaed-aae920a8e9b4` |
| grillhaehnchen | `24662310-ab53-4073-856b-fce94467fe9a` |
| lahmacun | `7b13c9f9-a7dd-476c-8f8c-bf9d28977b6f` |
| pide | `97f3dadf-8b52-4bc1-ba5d-306784cc9a44` |
| schnitzel | `4ed89636-9e79-4201-afff-c1ecb94e3b8b` |
| auflauf | `1d5beb13-eecc-4099-b17e-bd5c08365955` |
| pizza | `7de68c9a-996d-4aba-b7d9-df75fef33b70` |
| calzone | `351bb54f-7338-4517-b6ba-d54b3737d161` |
| pizzabroetchen | `836900ae-3610-41e0-b032-a29067db6db0` |
| snacks | `9650fcc4-be53-476f-96a9-7a8dc0abb8f4` |
| salat | `91940ea4-b600-4ef3-8a03-ad95a6cf2c1c` |
| extras | `7efb3e1c-056c-483d-918c-f598fa4f2291` |
| getraenke | `89fbec53-ab7e-4ae7-bfc0-2cab2d659e71` |

Alle diese Bilder sind KI-Beispielbilder. Die Seite kennzeichnet sie („KI-Beispielbild“ am
Titelbild und an jedem Kategorie-Band, dazu der Satz „Die Bilder sind KI-Beispiele. Das Gericht
kann anders aussehen.“ über der Karte und im Fuß).

## Kennzeichen in der Datei

Jede Bilddatei in `img/kategorien/` und `img/design/` trägt seit dem 08.12.2026 zusätzlich ein
maschinenlesbares Kennzeichen: XMP mit `Iptc4xmpExt:DigitalSourceType` =
`http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia` (der IPTC-Wert für
„vollständig von KI erzeugt“). `test/nachbesserung-2026-12.test.js` prüft das bei jedem Lauf.
Wer ein Bild neu exportiert oder ersetzt, muss das Kennzeichen wieder setzen, zum Beispiel:

    webpmux -set xmp ki.xmp bild.webp -o bild.webp      (WebP)
    magick bild.jpg -profile xmp:ki.xmp bild.jpg        (JPG)

## Rechte an den KI-Bildern (Stand 08.12.2026, keine Rechtsberatung)

- Higgsfield beansprucht laut Nutzungsbedingungen (higgsfield.ai/terms, Stand 23.10.2026, Ziffer 4.4)
  kein Eigentum an den erzeugten Bildern; gewerbliche Nutzung ist nicht eingeschränkt.
- Der Nutzer versichert, dass seine Inhalte keine Rechte Dritter verletzen (Ziffer 4.2). Dass
  Higgsfield keine Gewähr für die Bilder gibt und die Rechteklärung beim Nutzer liegt (Ziffer 13),
  ist nur aus einer Zusammenfassung der Seite bekannt, nicht am Wortlaut geprüft.
- Higgsfield darf Eingaben und Bilder zum Training verwenden (Ziffer 4.4).
- Nach deutschem Recht sind rein KI-erzeugte Bilder voraussichtlich nicht urheberrechtlich
  geschützt. Der Laden kann das Kopieren also wohl nicht verbieten.
- In den Bildern sind keine Marken, Logos, Verpackungen und keine Personen zu sehen (Sichtprüfung
  08.12.2026). Am Titelbild ist nur eine Hand am Messer zu sehen.
- Ausführlich mit Quellen: Second Brain, `wiki/themen/ki-bilder-rechte.md`.
