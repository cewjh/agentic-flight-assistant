# Design

**Idea.** "Yelkovan" is both a shearwater, the bird that skims the waves, and the minute hand of a clock. The mark is a clock at ten past ten that reads as a bird in flight: its two wings are the hands. The home page shows that clock running, with the next departures from İstanbul Airport (İGA) around it. This is the one bold element. Everything else stays quiet.

The direction comes from the name and from airport signs. It is not based on another airline's site.

## Color

Defined in `app/app.css`; use the names, never raw values.

| Token | Value | Role |
|---|---|---|
| `deep` | `#083D4A` | Hero, footer and chat header ground; headings |
| `ocean` | `#0F6B7A` | Buttons, links, focus on light ground |
| `surface` | `#EDF4F4` | Quiet ground: table heads, chat bubbles, hover |
| `accent` | `#FFC83D` | The minute hand and the main action on dark ground. Nothing else |
| `ink` | `#10262C` | Text |
| `muted` | `#4F666D` | Secondary text |
| `line` | `#CBDADC` | Borders |
| `success` / `warning` / `danger` | `#1B6E3F` / `#8A5200` / `#A8261C` | On time, delayed, cancelled or failed; always with words, never color alone |

The page ground is white. There is no dark mode.

## Type

One family, Archivo, in two widths: 115% for headings and clock times, 100% for the rest. Times and amounts use tabular figures. Sizes: 14, 16, 18, 22, 30, 44, 60 px. Body is 16 px and lines stay under 70 characters. Sentence case everywhere: no all-caps labels, no small label above a heading.

## Space and shape

4 px scale; content width 1120 px; sections 64 px apart on phones and 96 px on desktop. Radius 4 px for controls, 10 px for cards and the chat panel, none for tables and sections. One shadow, only on the chat panel, because it floats.

## Components

- **Button:** `accent` on dark ground, `ocean` on light, outlined for the second choice. A button says what happens: "Onayla ve iptal et", not "Tamam".
- **Board row:** time first and largest, then city, flight number, status.
- **Status:** dot plus word.
- **Cards** are for things you can hold: a ticket, an approval. Text sections are not cards.
- **Motion:** the hands sweep from the bird to the current time once per load. Other motion only answers an action. `prefers-reduced-motion` turns all of it off.
- **Images:** no stock photos and no emoji. Icons are Lucide, only where they replace a word in a tight space.

## Words

Address the passenger as "siz". Say what the airline does, not how good it is. An error says what happened and what to do next.
