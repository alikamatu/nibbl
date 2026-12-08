# Nibbl colour palette (Clean Scan)

| Colour | Hex | RGB | HSL | CMYK (approx.) | Role | Share |
|---|---|---|---|---|---|---|
| **Midnight** | `#0B1F33` | 11, 31, 51 | 210°, 65%, 12% | 78/39/0/80 | Text, dark surfaces, primary logo colour | 20% |
| **Scan Blue** | `#2E5BFF` | 46, 91, 255 | 227°, 100%, 59% | 82/64/0/0 | Primary action colour | 15% |
| **Paper** | `#F6F8FB` | 246, 248, 251 | 216°, 38%, 97% | 2/1/0/2 | Default background | 45% |
| **Mist** | `#DCE4EE` | 220, 228, 238 | 213°, 35%, 90% | 8/4/0/7 | Cards, dividers, quiet fills | 10% |
| **Signal Lime** | `#C8F34D` | 200, 243, 77 | 76°, 87%, 63% | 18/0/68/5 | Highlight and success accent | 5% |
| **Slate** | `#5B6B7F` | 91, 107, 127 | 213°, 17%, 43% | 28/16/0/50 | Secondary text | 5% |

## Usage proportions
Roughly: **Paper 45% · Midnight 20% · Scan Blue 15% · Mist 10% · Signal Lime 5% · Slate 5%.** Neutrals carry the layout, Scan Blue does the work, Signal Lime is the one highlight per layout.

## Roles
- **Midnight** `#0B1F33`: Headlines, body text on light, dark panels, app icon background.
- **Scan Blue** `#2E5BFF`: Buttons, links, key UI, the logo dot and mark centre on light backgrounds.
- **Paper** `#F6F8FB`: Page and screen backgrounds, cards on white.
- **Mist** `#DCE4EE`: Borders, dividers, disabled fills, secondary panels.
- **Signal Lime** `#C8F34D`: One highlight per layout: tags, success, the logo dot on dark. Never as text on light backgrounds.
- **Slate** `#5B6B7F`: Captions, helper text, metadata, icons that should recede.

## Recommended text pairings (WCAG 2.2 AA, 4.5:1 for normal text)
| Pairing | Ratio | Use |
|---|---|---|
| Midnight on Paper | 15.7:1 | Body text, default |
| Midnight on White | 16.7:1 | Body text on cards |
| Midnight on Mist | 13.0:1 | Text on quiet panels |
| Midnight on Signal Lime | 13.0:1 | Highlight tags, highlighted words |
| White on Midnight | 16.7:1 | Reversed text |
| White on Scan Blue | 5.2:1 | Button labels |
| Signal Lime on Midnight | 13.0:1 | Accent text on dark |
| Slate on Paper | 5.1:1 | Secondary text |
| Slate on White | 5.4:1 | Secondary text on cards |
| Scan Blue on Paper | 4.9:1 | Links and key UI on light |
| Scan Blue on White | 5.2:1 | Links on cards |

## Pairings that do NOT pass AA for normal text
- **Signal Lime on White / Paper / Mist** (1.3:1): never use lime as text or a thin line on light backgrounds. Use it as a fill with Midnight text on top.
- **Scan Blue on Midnight** (3.2:1): fails for text. Use White or Signal Lime on Midnight, and use Scan Blue on dark only for large shapes and graphic elements.
- **Slate on Mist** (4.2:1): borderline, keep it for 18px+ or switch to Midnight.
- **Mist on White / Paper**: decorative lines and fills only, never text.

## Full contrast matrix
Ratios are calculated with the WCAG 2.2 relative-luminance formula. AA needs 4.5:1 for normal text (under 18px regular or 14px bold), 3:1 for large text and UI components.

| Text colour | on Background | Ratio | Result |
|---|---|---|---|
| White `#FFFFFF` | Midnight `#0B1F33` | 16.69:1 | AAA |
| Paper `#F6F8FB` | Midnight `#0B1F33` | 15.69:1 | AAA |
| Signal Lime `#C8F34D` | Midnight `#0B1F33` | 13.02:1 | AAA |
| Mist `#DCE4EE` | Midnight `#0B1F33` | 13.02:1 | AAA |
| Scan Blue `#2E5BFF` | Midnight `#0B1F33` | 3.22:1 | AA large / UI only |
| Slate `#5B6B7F` | Midnight `#0B1F33` | 3.06:1 | AA large / UI only |
| Midnight `#0B1F33` | Mist `#DCE4EE` | 13.02:1 | AAA |
| Slate `#5B6B7F` | Mist `#DCE4EE` | 4.25:1 | AA large / UI only |
| Scan Blue `#2E5BFF` | Mist `#DCE4EE` | 4.04:1 | AA large / UI only |
| White `#FFFFFF` | Mist `#DCE4EE` | 1.28:1 | Fail |
| Paper `#F6F8FB` | Mist `#DCE4EE` | 1.21:1 | Fail |
| Signal Lime `#C8F34D` | Mist `#DCE4EE` | 1.00:1 | Fail |
| Midnight `#0B1F33` | Paper `#F6F8FB` | 15.69:1 | AAA |
| Slate `#5B6B7F` | Paper `#F6F8FB` | 5.12:1 | AA |
| Scan Blue `#2E5BFF` | Paper `#F6F8FB` | 4.87:1 | AA |
| Mist `#DCE4EE` | Paper `#F6F8FB` | 1.21:1 | Fail |
| Signal Lime `#C8F34D` | Paper `#F6F8FB` | 1.20:1 | Fail |
| White `#FFFFFF` | Paper `#F6F8FB` | 1.06:1 | Fail |
| White `#FFFFFF` | Scan Blue `#2E5BFF` | 5.18:1 | AA |
| Paper `#F6F8FB` | Scan Blue `#2E5BFF` | 4.87:1 | AA |
| Signal Lime `#C8F34D` | Scan Blue `#2E5BFF` | 4.04:1 | AA large / UI only |
| Mist `#DCE4EE` | Scan Blue `#2E5BFF` | 4.04:1 | AA large / UI only |
| Midnight `#0B1F33` | Scan Blue `#2E5BFF` | 3.22:1 | AA large / UI only |
| Slate `#5B6B7F` | Scan Blue `#2E5BFF` | 1.05:1 | Fail |
| Midnight `#0B1F33` | Signal Lime `#C8F34D` | 13.02:1 | AAA |
| Slate `#5B6B7F` | Signal Lime `#C8F34D` | 4.25:1 | AA large / UI only |
| Scan Blue `#2E5BFF` | Signal Lime `#C8F34D` | 4.04:1 | AA large / UI only |
| White `#FFFFFF` | Signal Lime `#C8F34D` | 1.28:1 | Fail |
| Paper `#F6F8FB` | Signal Lime `#C8F34D` | 1.20:1 | Fail |
| Mist `#DCE4EE` | Signal Lime `#C8F34D` | 1.00:1 | Fail |
| White `#FFFFFF` | Slate `#5B6B7F` | 5.45:1 | AA |
| Paper `#F6F8FB` | Slate `#5B6B7F` | 5.12:1 | AA |
| Signal Lime `#C8F34D` | Slate `#5B6B7F` | 4.25:1 | AA large / UI only |
| Mist `#DCE4EE` | Slate `#5B6B7F` | 4.25:1 | AA large / UI only |
| Midnight `#0B1F33` | Slate `#5B6B7F` | 3.06:1 | AA large / UI only |
| Scan Blue `#2E5BFF` | Slate `#5B6B7F` | 1.05:1 | Fail |
| Midnight `#0B1F33` | White `#FFFFFF` | 16.69:1 | AAA |
| Slate `#5B6B7F` | White `#FFFFFF` | 5.45:1 | AA |
| Scan Blue `#2E5BFF` | White `#FFFFFF` | 5.18:1 | AA |
| Mist `#DCE4EE` | White `#FFFFFF` | 1.28:1 | Fail |
| Signal Lime `#C8F34D` | White `#FFFFFF` | 1.28:1 | Fail |
| Paper `#F6F8FB` | White `#FFFFFF` | 1.06:1 | Fail |
