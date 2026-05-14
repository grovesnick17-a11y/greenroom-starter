# Settlement Review — case study notes

**Feature:** Settlement Review layer on the show settlement page. A deterministic, server-rendered review checklist that surfaces likely-dispute points before the 2am tour-manager conversation, plus a "Show your work" provenance card that names the source of every number on the page.

**Main route:** [`/shows/show_coastal_spell_dispute/settle`](http://localhost:3000/shows/show_coastal_spell_dispute/settle)

**Test routes:**

- [`/shows/show_coastal_spell_dispute/settle`](http://localhost:3000/shows/show_coastal_spell_dispute/settle) — rose "Needs review before sign-off" header, two flags (ambiguous marketing recoup at HIGH, stale dispute status at MEDIUM), evidence collapsed behind "Why this fired" expanders.
- [`/shows/show_0082/settle`](http://localhost:3000/shows/show_0082/settle) — clean flat-deal show. Renders the emerald "Looks clean" empty state with the "Walk in confident" subhead.
- [`/shows/show_0277/settle`](http://localhost:3000/shows/show_0277/settle) — Hwang/WME Courier show with a disputed marketing recoup. Fires the cross-show agent pattern flag *"Daniel Hwang has disputed marketing recoups N times before"* and the orphaned-disputed-recoup flag (settlement status is `paid` but the line item is still `disputed`).

**Loom walkthrough:** https://www.loom.com/share/1f23fac751e9465a94d7b1dbb3284f89

The PDF memo is the official explanation. This file is a reviewer convenience.
