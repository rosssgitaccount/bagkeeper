# Bagkeeper

A local-first, phone-friendly organizer for Magic: The Gathering collections stored with **chaos sorting**: cards go into numbered **team bags** in whatever order you bag them, the bags sit in rows inside cardboard boxes, and Bagkeeper is the index that tells you exactly which bag every card is in.

- **Import fast** from ManaBox (primary), Delver Lens or Moxfield CSVs, pasted text lists, or any CSV (column mapper).
- **Find any card instantly**: `Lightning Bolt → B1-R2-07 ×3 · B2-R1-03 ×1 (foil)`, with Scryfall-style query syntax.
- **Browse** with a full filter form (name, rules text, type line, color and commander identity, card type, supertype and subtype (creature types and more), rarity, **Scryfall tags** with a searchable list of every tag, mana value, power/toughness, keywords, formats, printing, artist, finish, where, language, condition, price, your tags, set), in a grid or a full-screen **flip-through**.
- **Pull decks**: paste a decklist, get a pick list grouped by bag in walking order, a missing list, and a one-tap **Return deck**.
- **Storage switch**: the Storage tab has **Bags · Binder · Decks · Tasks** at the top.
- **Move now or later**: every move asks whether you already moved the card (it changes place straight away, with a ✓ Moved confirmation) or want it as a **task** that only applies when you tap **Card has been moved**.
- **My decks**: record the decks you already have built (paste the list), see what's in each and what it's worth, move cards in from your bags and take decks apart.
- **Binder pages**: pick your binder's pocket layout (3×3, 4×4, …) and flip through a digital copy of it; find which page and pocket any card is in.
- **Price changes**: TCGplayer's daily prices for the last 30 days show which of your cards are trending up or down (with a small graph), and you're told when a card should go into or come out of the Binder.
- **Deck ideas**: popular decks from MTGGoldfish and EDHREC, ranked by how many of their cards you already own or by what finishing them would cost, searchable by deck or card, with where each card is and a one-tap pull list.
- **Precons & sets**: how close you are to putting a preconstructed deck back together (Commander precons, Archenemy, Planechase, Duel Decks, …), counting the exact printings, and how much of each set you own.
- **Binder for valuable cards**: anything over $5 (TCGplayer market price, adjustable) is flagged on import and pulled out of the stack before bagging; the Binder page lists any still in bags, by bag.
- **Keep physical and digital in sync**: QR bag labels, capacity and fill tracking, low-bag flags, a consolidation planner, and easy moves.
- Works **offline** (PWA), stores everything in your browser (IndexedDB), and can optionally **sync** between your phone and computer through your own free Supabase project.

Card data and images come from the public [Scryfall API](https://scryfall.com/docs/api). Bagkeeper is unofficial Fan Content and isn't affiliated with Wizards of the Coast or Scryfall.

---

## Getting around

Everything is in a few sections:

| Section | Pages |
| --- | --- |
| **Collection** | Search · Browse · Wishlist |
| **Add cards** | Import · Quick add · Import history |
| **Storage** | Bags · Inbox · Binders · Tasks · Consolidate · Labels |
| **Decks** | My decks · Cubes · Pull lists · Deck ideas · Precons & sets |
| **Insights** | Overview (collection value, totals, colors, top cards) · Price changes · Spares |
| **Social** | Share links (friends will go here) |
| Settings | Settings · Undo history |

On a computer the sidebar lists the sections; each folds open to its pages (the one you're in stays open, and the ones you open are remembered). Settings and Undo history are the icons at the bottom. On a phone the bottom bar has **Collection · Add · Storage · Decks · More**; More lists everything, starting with Insights, Social and Settings. Inside a section, tabs across the top switch between its pages (with counts, e.g. bags, binder cards, tasks to do).

**Looking through cards**: on a phone or tablet, tap a card in any list or grid (Search, Browse, a bag, a deck, its planned cards and pictures, a cube, a set, the wishlist, price changes, spares, tasks, the binder) and it opens big with its set, price and where your copies are; swipe to the next card in that list (**Open card page** for the rest). In a bag's grid, press and hold a card to select it. On a computer a click opens the card's page as before. Picture grids (Browse, bags, sets) have **− size +** to make cards bigger (fewer per row) or smaller (more per row); the size is kept on the device for every grid. On a card's page, **Printing** under each of your copies changes which printing it is (as well as foil, condition and language).

On a keyboard, **/** jumps to the search box (on a deck, its add-a-card box; elsewhere Search). **Back** returns to where you were on the page you left, e.g. the same spot in a long search.

## Quick start

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev
```

Open the printed URL (usually http://localhost:5173). On first run Bagkeeper creates **Box 1** (a 3200-count "Monster" box with 4 rows) and explains the bag IDs in three short screens (you can skip them).

Want to look around first? **Settings → Load demo data** adds 2 boxes, 12 bags and ~150 real cards (looked up on Scryfall, so you need to be online).

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run build` | Type-checks and builds the static site into `dist/` |
| `npm run preview` | Serves the production build locally |
| `npm run test` | Runs the Vitest + React Testing Library suite |
| `npm run lint` | ESLint plus TypeScript type-checking |

To test on your phone during development: `npm run dev -- --host`, then open the "Network" URL on your phone (same Wi-Fi).

---

## Importing from ManaBox, step by step

The idea: scan **one bag's worth of cards** at a time, keep the scanned pile together, and let Bagkeeper tell you where to split it.

1. In **ManaBox**, scan the stack into a new (or empty) binder or list. If you put each scanned card face-down on a new pile, the last card scanned ends up on top — the import screen tells you which card should be on top of your pile, so you can check it against the real pile and switch **Top of your pile** if needed. Card 1 in every instruction is the card on top of the pile.
2. Open that binder/list in ManaBox, use its menu to **Export → CSV**, and save or share the file (to your Files app, Drive, email, etc.).
3. In Bagkeeper, tap **Import** → **Choose file** and pick the CSV (or drag it onto the drop zone on desktop). The format is detected from the header row; ManaBox's `Scryfall ID` column is used so every printing matches exactly.
4. Choose where the cards go:
   - **Recommended bags** (default): tops off partly-filled bags first (the best fit — the smallest gap that still holds the stack, to avoid splitting), then reuses empty bags, then opens new bags.
   - **Auto-fill bags**: start at a bag you pick (for example `B1-R1-01`), fill it to capacity in scan order, then continue to the next positions, creating bags as needed.
   - **Existing bag**, **New bag** (next free position in a box/row), or **Inbox** (place later).
5. **Binder cards**: cards worth more than the binder amount (default $5, TCGplayer market price via Scryfall) are marked `→ Binder`, and you get a first instruction like `Pull 2 cards over $5.00 out of the stack for the binder first: #1 Rhystic Study ($68.19), #3 Ragavan ($39.13)`. The bag instructions then count the stack without them. Untick **Send cards over $5.00 to the Binder** to bag everything.
   **Cards that join their twins**: when a bag that still has room already holds the same card as one in the stack (an identical copy first, otherwise another printing), that card goes into that bag next to it instead of being bagged with the rest; you get an instruction like `Pull 2 cards out of the stack to go next to the same card in a bag: #1 Opt → B1-R1-01, #3 Abrade → B1-R1-02`, and the bag instructions count the stack without them. A twin joins the existing stack (or sits right behind it), the room it takes is kept out of the plan for the rest, and Undo import takes it back out. Untick **Put cards with the same card already in a bag** to bag the stack as it is. (Used with Recommended bags, Auto-fill and New bag.)
6. Check the **preview**: ✓ exact match, ~ fuzzy match, ✗ unresolved. Tap **Fix** on any row to search by name and pick the exact printing. Untick rows to skip them.
7. Tap **Import**. Everything is written in one transaction, and you get **physical instructions**, e.g.
   `Cards 1–14 → top off B1-R1-04 (36→50) (first: Opt · last: Shock)` and `Cards 15–64 → B1-R2-07 (new bag — new label)` — the first and last card names tell you exactly where to cut the stack.
8. Tap **Print new labels** for any new bags. Every import can be undone later from **Import → History**.
9. Left the screen before sorting? The Import page shows **View sorting instructions** for your last import, and every entry in **Import → History** has a **Sorting instructions** button that brings back the full steps.

Other formats work the same way:

- **Delver Lens CSV** — columns vary by export settings; common names (Name, Edition/Set, Collector Number, Foil, Quantity/Count, Condition, Language, Scryfall ID) are detected.
- **Moxfield collection CSV** — `Count, Tradelist Count, Name, Edition, Condition, Language, Foil, Tags, …`.
- **Text lists** (paste them): `4 Lightning Bolt`, `4x Lightning Bolt`, `1 Sol Ring (C21) 263`, `1 Sol Ring (C21) 263 *F*`, or just `Lightning Bolt`. Blank lines, `//` comments and headers like `Sideboard` or `Commander` are ignored.
- **Any other CSV** — you get a column-mapping screen, and the mapping is remembered for files with the same columns.

**Language**: non-English cards carry a purple tag (**JP**, **DE**, …) everywhere they're listed. On the import review, **Language** sets every card in the import at once (ManaBox's Language column is read automatically); tap **Edit** on a row to change just that card. Adding cards inside a bag has language buttons too, and they stay set for the next card. Search with `lang:ja`.

**Quick add** (Add cards → Quick add) builds a list of new pickups without a scanner: type a name, pick the printing, set copies, finish, condition and language (condition and language stay as you set them for the next card), and tap **Add to the list**. Nothing goes into your collection yet; the list is kept on the device, and you can change counts or clear it. When you're done, **Sort these cards…** opens the import review for the whole list: pick Recommended bags, Auto-fill, a bag or the Inbox, with the Binder and “same card already in a bag” steps, and one set of sorting instructions for the pile. It's one import (undo it from Import history), and the list empties once it's in. Put each card on your pile as you add it; the “Top of your pile” setting tells it which end is card 1.

---

## The bag ID scheme

```
B1-R2-07
│  │  └─ 7th bag in the row (zero-padded)
│  └──── row 2 of the box
└─────── box 1
```

- Boxes: Monster 3200 (4 rows), Shoebox 1600 (2 rows), 800-count (1 row) or Custom.
- Bags default to a capacity of 50 cards (change the default in Settings or per bag).
- **Bags per row**: set how many team bags fit in one row (Settings → Bags per row for every box, or per box with the ⚙ button on the Storage map for boxes of a different size; 0 = no limit). Each row on the Storage map shows `12/21 bags` and the value of the cards in that row (each box shows its total too), and a full row says **Row full** and won't take another bag. Imports and printed-ahead labels continue on the next row (then the next box) instead of running past the limit. Changing the limit never moves existing bags. **Rows of thick bags**: tap a row's bag count (e.g. `5/4 bags`) to set how many fit in just that row: **This row is full now** sets it to the bags already there, or type a number, or go back to the box's setting. The box's ⚙ settings also list every row (**Some rows hold a different number of bags**).
- **Bag order**: Bagkeeper remembers the order cards went into each bag. An import puts card 1 (the top of your stack) first; cards added later (top-offs, moves, returned decks) go to the back. A bag's page lists cards in bag order with their positions (`#1`, `#2–3`, …), back to front, or A–Z. **Change the order by dragging**: in the list view (bag order), grab a card by the ⋮⋮ handle on the left and drag it up or down (mouse or finger; the page scrolls near the top and bottom edge), or focus the handle and use the ↑ ↓ keys. A stack moves as a whole; the new order is saved when you let go, with Undo. Works in the Inbox too.
- **Front card**: every bag on the Storage map and on its own page shows its front card (card 1) with a picture, an easy way to spot the bag.
- Order is only as good as the list you import: identical cards in one stack share a row (e.g. ManaBox's Quantity column), so they show at the position of the first copy.
- Moving a bag to another box/row changes its ID; the app warns you and offers a new label.
- You can pick another label format in Settings (tokens `{box} {row} {pos} {pos2} {pos3}`); `B1-R2-07` is the default, and QR codes printed in the default format keep working.
- Special locations: **Inbox** (imported but not placed yet) and **Out: {deck name}** (pulled for a deck; the cards still reserve their space in their original bag).

Labels (Storage → print icon, a bag's **Label** button, More → Print labels, or after an import) have the bag ID in large type and a **QR code** that opens `#/bag/B1-R2-07` in the app. Print at 100% scale. Two formats:

- **Stickers**, 2″ × 1″ (27 per letter page), for the outside of the bag.
- **Bag inserts**, 2.5″ wide and 4.75″ tall (4.5″ and 5″ also available; 6 per page). Cut along the dashed lines and stand the insert at the bottom of the team bag behind the cards. The top 1.1″, with the ID and QR code, sticks up above the bag so you can read it while the bags stand in the box.

**Print ahead** (Labels for → Future bags): pick a box, row, starting position (defaults to the next free one) and how many (defaults to one full page). Labels printed ahead are remembered, so when an import later opens those bags it doesn't ask you to print them again.

**Split instructions with repeated cards**: when a cut falls inside a run of identical cards, the instruction says which copy, e.g. `last: Tempest Hawk (copy 2 of 4 in a row; the other 2 go in the next bag)`. This assumes the copies are together in the pile; if the import file lists them as one row (a quantity), Bagkeeper can't know where scattered copies physically are.

**Checking a bag card by card**: on a bag's page tap **Check cards one by one**. You see one physical card at a time in bag order (#1, #2, …), with big buttons to set Normal / Foil / Etched and the condition, language buttons (**EN**, **JP**, DE, FR, IT, ES, PT, KO, RU, CS, CT, plus More… for rare ones), and **Change version…** to pick the right printing. Changes save immediately (with Undo); swipe or tap **Next**. For a stack of identical cards you choose whether a change applies to **this card** (it is split off into its own stack and keeps its exact place in the bag) or **all** of them.

**Foreign-language cards show their own picture**: a card set to Japanese, German, French, … shows Scryfall's picture of that language's printing everywhere it appears (bags, the card checker, binder pages, search, decks, pull lists, the card page). Each picture is looked up once and remembered on the device; when Scryfall has no picture in that language, the English one is shown. On a card's page, every copy under **My copies** has its own picture, and copies of a different printing from the one you're viewing are marked **Other version** (tap the picture to open that version).

**Checking only new or unchecked cards**: each stack remembers when it was checked (moving past it with Next counts). When cards are added to a bag after it was checked, the bag page says e.g. "3 cards not checked yet: #48–50" with **Check unchecked (3)**. You can also check any range of positions ("Check cards 40 to 50"); the checker shows the real bag position ("Card 48 of 50") and how many are left in that session. Adding a copy to an existing stack marks that stack unchecked again.

On the **Storage** map each bag shows its check status: a green **✓** when every card has been checked, or an amber **✓ N to check** when some cards (e.g. new ones at the back) haven't been; no mark means it has never been checked.

**Prices while checking**: the card checker always shows the card's TCGplayer price on the picture. It is highlighted in blue at **$2 or more** (Settings → Binder & scanning → "Highlight prices of at least") and red, with a note, when it is over the binder amount. Bag lists highlight the same cards. Identical cards in a row get a "×2 in a row" tag and a note to bring any copy that isn't right behind to the front.

**Keeping the same card together**: while you check a bag, the checker notices when the card on screen has the same name as a card elsewhere in the bag (any printing) that isn't next to it. If that one is behind you (already checked), it says e.g. "#5 is also Sol Ring: take this card out and put it right behind it"; tap **Done** once it's there. If it's further back, it says to **set it aside**; when you reach that card you're told "Put the card you set aside here, right behind this card, as #12", and the next card on screen is the one you set aside, in its new place. Either way it keeps going with the card that was next, and **Leave it here** skips it. Changing a card's version never makes it jump: a stack that becomes identical to another one stays where it is until you move it there (then the two become one stack).

**Hands-free checking**: in the card checker tap **Voice** (or press **M**) and say the name of any button on screen (Next, Previous, Normal, Foil, Etched, NM, LP, MP, HP, DMG, Change this card, Change all, Change version, **Set aside** (also "put it aside", "it's behind"), **Leave it here**, Remove this card, Done; any yes also means **Next**: "yes", "yeah", "yep", "okay", "alright", "sure", "correct", "got it", "uh-huh", "sounds good"…), a language (**English**, **Japanese**, **German**, **French**, **Italian**, **Spanish**, **Portuguese**, **Korean**, **Russian**, **Chinese** / **traditional Chinese**), or **next**, **back**, **foil**, **normal**, **etched**, **near mint**, **lightly played**, **moderately played**, **heavily played**, **damaged**, **all** / **this card**, **version**, **done** or **stop**. You don't even need the word "version": say a set code ("M19", "MH2") or the collector number as printed on the card ("146", "146 of 280") and it switches to that printing of the current card. Said on their own, only exact matches among that card's printings count, so stray words never change anything. Or say **version** followed by a set code to switch printings: "version M19", "version MH2 384" (set code and collector number), "version em aitch two" or a set name ("version Ixalan"); add "next" to move on in the same breath. Only that card's own printings are searched; if nothing matches, the version list opens filtered to what it heard. A ✓ flashes for each command it acts on, and the status shows **Reconnecting…** for the moment the browser restarts listening (browsers stop after pauses and about once a minute; Bagkeeper restarts it automatically). It acts as soon as it hears a command word, so you can say "foil next" in one go. It uses the browser's speech recognition (Chrome, Edge, Safari) and asks for the microphone the first time. On a keyboard: **Space**/**→** next, **←** back, **F**/**N**/**E** finish, **1–5** NM/LP/MP/HP/DMG, **J** Japanese/English, **A** all copies, **V** version, **S** set aside, **L** leave it here. Finishing a bag records the date, shown on the button as **Last checked …**.

**Removing one copy**: a stack with more than one copy has a **−1** button on the bag page, and the card checker has **Remove this card**, so a duplicate scan can be removed without losing the real card. Deleting selected cards that include duplicates asks: **one copy of each** or **all copies**. Everything can be undone.

**Adding cards to a bag**: on a bag's page tap **Add cards to this bag**, type a name, tap the version, set foil, condition and quantity, and **Add**. Cards go in at the back of the bag and the panel stays open for the next one.

**Editing cards in a bag**: tap **Edit** on any card on a bag's page to change its version (printing), finish (normal / foil / etched), condition, language or quantity. Foil and etched cards show a rainbow **✦ FOIL** tag everywhere cards are listed.

---

## Search syntax cheat sheet

Bare words match card names (case-, accent- and typo-tolerant: `lightnig bolt` finds Lightning Bolt). Combine terms with spaces (AND), `or`, `-` for NOT, and parentheses.

| Query | Meaning |
| --- | --- |
| `c:r` · `c:wu` · `c=r` · `c>=2` · `c:m` · `c:c` | Colors: includes red · includes white **and** blue · exactly red · 2+ colors · multicolor · colorless (guild/shard names work too: `c:boros`) |
| `id:esper` · `id<=rg` | Color identity within (for Commander) |
| `t:instant` · `t:"legendary creature"` · `t:elf` | Type line has these words (word starts: `t:ape` is Ape, not Shapeshifter) |
| `o:"draw a card"` · `o:"~ deals 3"` | Oracle text contains (`~` = the card's name) |
| `cmc<=3` · `mv=2` | Mana value |
| `r:mythic` · `r>=rare` | Rarity |
| `s:mh3` | Set code |
| `is:foil` · `is:etched` · `is:nonfoil` · `is:dfc` · `is:commander` · `is:inbox` · `is:binder` · `is:out` | Finish and other properties |
| `tag:trade` | Your tags |
| `bag:B1-R2-07` · `bag:B1-R2*` · `bag:inbox` | Location (wildcard with `*`) |
| `box:1` · `row:2` | Box number / row |
| `price>5` · `usd>=1` · `eur<2` | Price per copy (USD unless `eur`) |
| `lang:ja` · `cond:LP` · `cond<NM` | Language and condition |
| `qty>=4` · `f:commander` · `cn:263` | Quantity, format legality, collector number |
| `!"Lightning Bolt"` | Exact name |
| `-t:land` · `t:artifact or t:enchantment` · `(c:u or c:b) t:legendary` | Negation, or, grouping |
| `otag:ramp` · `otag:removal c:b` · `-otag:mana-rock` | **Scryfall tags** (function tags from Scryfall Tagger) |
| `art:dragon` · `atag:cat` · `artist:"rebecca guay"` | Art tags and artist (match the exact printing you own) |
| `is:promo` · `is:reprint` · `is:firstprint` · `is:fullart` · `is:borderless` · `border:black` · `is:showcase` · `is:extendedart` · `is:retro` · `is:textless` · `is:serialized` | The printing you own, from the card details Bagkeeper keeps (instant, no Scryfall lookup) |
| `pow>=5` · `tou<2` · `kw:flying` · `frame:1997` | Anything else in [Scryfall's syntax](https://scryfall.com/docs/syntax) |

**Full Scryfall syntax**: any filter Bagkeeper doesn't know itself (Scryfall tags like `otag:`, art tags, `artist:`, `pow`/`tou`, `kw:`, `frame:`, …) is looked up on Scryfall, and the cards it finds are matched against yours, so it mixes freely with your own filters (`otag:ramp bag:B1*`, `t:creature -otag:mana-dork tag:trade`). Card-level filters match any printing you own; printing-level ones (artist, art, frame, border, full-art, …) the exact printing. Filters Scryfall also understands that sit next to it (color, type, text, mana value, rarity, set, format, price) go along with the lookup to keep it small and fast. A line under the search box shows each lookup (how many cards Scryfall found, or Scryfall's error), with **Open this search on Scryfall**. Lookups are remembered for half an hour and need a connection; while one runs the results say "Looking it up on Scryfall…" rather than "no cards". Bagkeeper keeps to Scryfall's limit of about two searches a second, so a big lookup (`otag:ramp` is 14 pages) takes several seconds.

Sort by relevance, name, price, mana value, color, set, date added or location (walking order).

**Where to search**: Search and Browse have a **Searching: …** button under the search box. It lists every place your cards are (Bags, Inbox, each binder, each deck, each cube, and cards pulled out for pull lists, with how many cards each holds) as checkboxes, plus quick choices: **Everything**, **Everything except decks**, **Everything except decks and cubes**, **Just bags, Inbox and binders**. “All decks” (or all cubes, all binders) ticks a whole group; turned off, it also leaves out ones you add later. The choice applies to both screens and is remembered on the device.

**Browse filters (no typing needed)**: Browse has the same search box, and **Filters** (also on the Search page, which opens Browse with your search) opens a form in sections: name, rules text and type line; color (match any, all, exactly or at most), commander color identity (including colorless), card type, **supertype** (Legendary, Snow, Basic, …), **subtype** (your most common ones suggested, plus a search over every creature, land, artifact, enchantment, planeswalker and spell type; match any or all) and rarity; **Scryfall tags** (popular ones as one-tap chips, plus a search over all ~5,500 function tags and ~13,000 art tags that you tick, matching all or any of them); mana value, power and toughness; keywords (Scryfall's full list); formats; printing (first printing, reprint, full art, borderless, showcase, extended art, retro frame, promo, Reserved List, Game Changer, …), artist, flavor text and finish; and your copies (where they are, language, minimum condition, price range or band, your tags) and set. The form is turned into search syntax (shown under it), combined with what you type, and Scryfall-only fields go to Scryfall as one lookup. **Saved views** ("Red instants", "Trade binder candidates") keep the whole form. The tag list is published with the app each week (`scripts/fetch-scryfall-tags.mjs`) and kept on the device.

---

## Pull lists (deck pulling)

1. **More → Pull lists → New**, paste a decklist (same text formats as imports) and tap **Build pick list**.
2. Any printing counts unless you tick **Exact printing**. Optionally ignore basic lands.
3. The pick list is grouped **by bag in walking order** (box → row → position), so you walk your boxes once. Check items as you pull them (or **Pull bag** / **Pull all**); they move to `Out: {deck}` and remember their original bag. Every pull can be undone.
4. **Missing** cards (not owned or not enough copies) are listed separately; **Copy missing list** gives plain `qty name` lines for a proxy tool or store.
5. When you're done with the deck, **Return deck** → *Return to original bags* (or *to Inbox*).

### Pull a list into a deck, cube or binder

**Pull a list in** (on a deck's or cube's page, on a binder's page, or **Pull lists → Pull into a deck or binder**, which also offers *A new deck…* / *A new cube…*): paste a list of cards (or load a .txt), choose where to **take copies from** (Bags, Inbox, other Binders; cards in your other decks and cubes are never taken), and optionally **Exact printing** and **Leave out basic lands**. **Find my copies** shows, before anything changes:

- how many are **already in** that deck or binder (they count, nothing moves);
- **where the rest are**, bag by bag in walking order (Inbox last), the same picks as a pull list (matching finish first, bags before the Inbox, big stacks first);
- what **you don't have** (with **Copy**, and which of those sit in another deck or cube), and a box to **add them to that deck's or binder's wishlist** (cards already on it aren't added twice);
- **how**: **Add them to Tasks** (pull them bag by bag and tick them off in Storage → Tasks; for a deck or cube they show as planned cards "In Tasks" until then) or **I'm pulling them now** (they move in at once; into a deck they remember their bag for taking it apart later). Undo works for the move.

Copies already waiting in Tasks aren't picked again.

**Which printing?** When you own a card in more than one printing (set, finish or language) and the list doesn't say which (no set code), it asks before anything moves: each printing you have is shown as a picture with its set and number, finish, language, how it looks (Old border, Borderless, Showcase…), how many you have, where they are and the price. Tap the one you mean; the button stays off until every such card is answered. A list line that names a set (`1 Mystical Tutor (DMR) 298`) picks that printing without asking. If the one you pick has fewer copies than the list wants, the rest come from your other printings (it says so).

## Moving cards: now or as a task

The **Move** dialog (on a card's page, from search results, or from a bag) lets you pick any bag, the Inbox, the Binder or one of **your decks**, then **When**:

- **I moved it now**: the card changes place in the app straight away, and you get a confirmation like `✓ Moved: Sacred Foundry B1-R2-04 → Deck: Vampires` (with Undo).
- **Add to tasks (move it later)**: nothing changes yet. The move waits in **Storage → Tasks** (the tab shows how many), grouped by the bag the cards are in now, in walking order. Once you have physically moved the card, tap **Card has been moved** (or **All moved** for a bag or everything) and it changes place, with a `✓ Confirmed` message. **Cancel** drops the task. The card's page and its bag's page also show the pending move.

Tasks are saved on the card itself, so they sync to your other devices. Cards moved into a deck remember their bag, so taking the deck apart puts them back.

## My decks

**More → My decks** keeps track of decks you have built.

- **From cards I own (or want)** is the default in Add deck and Add cube; the other choice, **New cards, not in Bagkeeper yet**, is for a deck or cube you have in paper whose cards aren't in your collection (they're added to it). A list from your own cards is a plan: it can be incomplete and include cards you don't have.
- **A deck you're building**: a work-in-progress plan with any cards, owned or not. Paste the list you're working towards (lines with just a card name are planned as *any printing*), or start empty and build it card by card with the **search box** on the deck: type a name (`4 Lightning Bolt` plans four) and pick it with a click or Enter. Your own cards come first with how many you have and which bags they're in; any other card (from Scryfall) can be planned too. **Printing…** picks an exact printing, finish and language; otherwise it's planned as *any printing*. Adding only plans the card: **nothing leaves your bags** while you work on the deck. **Paste a list** plans many cards at once (a card's **Want** button can also plan it for a deck). Planned cards are listed by type; each shows **You own it** with where your spare copy is, or **To get** with its price (a single card can still be pulled with **Pull this one now** or **As a task**). Cards still to get are on your **Wishlist** under *For {deck}* (spare copies you own are never listed there, and two decks don't both count the same copy); **Got it** puts the new card straight into the deck. Any card that arrives in the deck (taken from a bag, a finished task, New cards) comes off the plan, matching any printing. The deck shows "Building: 12 of 60 cards"; planned cards are never counted as yours, and deleting the deck drops its plan.
- **Pull it all out** (on a deck or cube with planned cards you own), when you like the deck, puts your own copies in, all at once. It says how many you have to spare and how many are still to get (and which of those are in another deck or cube: those are never taken), then asks: **take copies from** Bags, Inbox and/or Binders; **when you have more than one copy, use** the printing you planned (the default; a card planned as any printing takes the cheapest), the cheapest one, or the nicest one (foil, pricier printing); a list, open from the start, of the cards you have **more than one printing or copy** of, each with a menu to pick the exact copy (printing, finish, condition, tags, where it is, price); and **how**: **Add them to Tasks** (pull them out bag by bag when you're ready, in Storage → Tasks) or **I'm pulling them now** (they move in right away, remembering their bag). One undo step either way.
- **Add a deck you already have**: name, format, and paste its list (Moxfield, Archidekt, MTGO, Arena or plain text; set codes and `*F*` foils are kept). The cards are added to your collection as being in that deck, so search shows `Deck: {name}` for them. Lines that aren't recognised are listed on the deck so you can fix them.
- The list of decks shows, for each deck you're building, how many cards are still to get and what they would cost, with a **ready** badge for planned cards you already own. Sort it **by name**, **recently changed**, **fewest cards to get** or **cheapest to finish** (taken-apart decks stay last).
- A deck lists its cards by type (with the commander from a `Commander` section first), its value, and how much that changed this week.
- **List, Stacks or Pictures**: switch how a deck shows its cards (remembered on the device). **List** is the usual list, where you change things. **Stacks** lays the card pictures out in overlapping columns, like the big deck sites: only each card's name bar shows, the count (×4) is on it, and pointing at a card shows it big beside the column (**Z** blows it up). **Pictures** shows every card whole. Both group by **mana value** (the commander in its own column first, lands on their own, 7+ together), **type** or **color**, sort each column by name, mana value or price, and come in four sizes. Planned cards are in them too: faded when still to get, with a dashed outline when they're yours but not in the deck yet. On a phone, swipe the stacks sideways. Cubes have Stacks too (grouped by color to start with).
- **Sample hand** draws an opening 7 from the deck, planned cards included and the commander left out: **Draw** a card, **Mulligan** (it says how many to put on the bottom), or deal a **New hand**. It counts the lands and spells in hand.
- **Browse my cards** (on a deck or cube): what you own that fits. It lists the cards you have to spare (in bags, binders or the Inbox, not in a deck or waiting in Tasks), searched with the usual search words (`t:creature cmc<=2`, `o:draw`, `otag:ramp`, or empty for everything), kept to the commander's colors (a checkbox turns that off), leaving out what's already in the deck or planned; sort by name, mana value, price or walking order. **Plan it** adds a card to the plan; nothing moves.
- **Deck stats** (decks, not cubes) count the cards in the deck *and* the planned ones: the total against the format's size (Commander 100, Brawl 60, 60+ for the other constructed formats) with how many to go, lands, average mana value, a mana curve (cards in the deck and planned ones shaded apart) and spells by color. Problems are listed: too many cards, more than one copy in Commander or Brawl (basic lands and "any number of cards named" cards are fine), cards outside the commander's colors, and cards banned or not legal in the format.
- **The commander** of a deck you're building can be a planned card: with no `Commander` section and none chosen, a Commander deck uses its legendary creature (choose another in Suggested upgrades). **Copy list** copies the planned cards too (planned as any printing: just the name).
- **New pickups** adds cards you just got (not in Bagkeeper yet) straight into the deck; **Pull a list in now** pastes a list and moves your copies in right away (or as Tasks).
- The **−** button on a card takes copies out: back to the bag they came from, to the Inbox, or out of the collection (sold or traded).
- **Take apart** returns every card to its bag (the rest to the Inbox); an empty deck can be deleted. **Copy list** gives the decklist with set and number.
- A pull list you have pulled can become a deck with **Keep as deck**.
- **Suggested upgrades** (Commander decks): cards you already own, in your bags, binders or Inbox, that EDHREC recommends for the deck's commander and that aren't in the deck yet. They're ranked by how many of that commander's decks play them plus how specific they are to it (synergy), with where each copy is and its price. **Plan it** adds it to the deck's plan (it stays where it is until you pull the deck out); **Take now** moves a copy into the deck right away. The commander comes from the decklist's `Commander` section; pick another legendary creature from the deck with the Commander menu.
- **Swipe to build** (or tap a suggestion's picture) goes through the suggestions one card at a time, big. On a phone: swipe up to add (planned, like Plan it), left / right for the next one; **Add** and **Take now** buttons do the same. A thin bar on top shows the deck as it grows (tap it to switch): creatures / other spells / lands, or the mana curve, with the count and average mana value, and where the card on screen would go (+1). On a computer: ↑ or A adds, ← → move, and a panel beside the card shows the whole deck: count against 100, card types with the usual land count, the mana curve (planned cards lighter), colors, rule warnings and the cards you've added this time (click one to go back to it; **Take it off the plan** undoes it).
- **Swipe cards to buy** does the same with the recommended cards you don't own, each with its price (the cheapest printing this device knows of, else Scryfall's). Swipe up (or **Buy list**, ↑) plans it for the deck: it's on the deck's buy list and your wishlist. A running **To buy** total, the deck's planned cards you have no copy for at today's prices, sits at the top (and in the side panel on a computer, with what you added this time).

## Cubes

**Decks → Cubes** keeps your cubes apart from your decks. **Add cube** works like Add deck (*From cards I own (or want)*, the default, or *New cards, not in Bagkeeper yet*), plus **From CubeCobra**: paste a cubecobra.com link or the cube's ID and **Load list** fills in its card list (one card per line, no counts needed). A cube lists its cards by color like CubeCobra (White, Blue, Black, Red, Green, Multicolor, Colorless, Land), by mana value, with its value and this week's change; the search box, Paste a list, Pull it all out, New pickups, Copy list and Take apart work as for decks.

**Pictures, Stacks or List**: a cube shows as **Pictures** (the default on a computer; the page uses the full width of a big monitor) or as a **List**. Pictures are the card images by color and mana value, in a **Card size** you choose (Small, Medium, Large, Huge; remembered on the device); cards planned but not in the cube yet are faded with a **Planned** tag. Tap a card for its page, or point at it and press **Z** to blow it up (← → for the next card, **Z** or **Esc** to close).

- A cube you're building can be sampled and drafted with its planned cards too; the pull checklist marks the cards that aren't in your collection yet. In **Pictures**, planned cards you own aren't faded: they're tagged **Yours** with where they are (or **In Tasks** once queued); only cards still to get are faded, tagged **To get**.
- **Sample pack**: a random pack from the cube (9 to 20 cards, in cube order); **Another pack** deals a new one.
- **Draft it**: a draft against computer players. Pick players (2–12), packs (1–4) and pack size (shrunk to fit a small cube). The other players take the best card in their colors (card price stands in for power) or a random card. Tap a card and **Pick** it (or double-tap); packs pass left, right, left. **Finish for me** drafts the rest of your seat in your two main colors, and **Draft it for me** drafts your whole seat (optionally forcing colors). Afterwards you see every player's pool by color with its colors and mana curve, and **Pull your picks from the cube**: a checklist in the cube's order (color, then mana value) so you can take the real cards out in one pass, plus **Copy list**. The draft is kept while you move around the app (until **New draft**).

## Price changes

While the app is open and online, Bagkeeper updates the prices of every card you own **once a day** (TCGplayer market prices via Scryfall, which updates them daily) and keeps the earlier prices on the device as history (up to 120 updates per card). Turn it off with **Settings → Prices → Update prices daily**.

- **TCGplayer trend** (the default view on **More → Price changes**): TCGplayer's daily prices for the last 30 days, so you can see that a card went up over the last **1, 3, 7, 14 or 30 days** without the app having been open on those days. Each row has a small graph of that period. The prices come from [MTGJSON](https://mtgjson.com), which publishes TCGplayer's prices with daily history; the site's build turns them into a compact file once a day (`scripts/fetch-price-trends.mjs`, about 2 MB to download), and the app keeps the last copy for offline use. Printings worth under $1 all month aren't included.
- **Collection value graph** (top of Price changes, and on Stats): what the cards you own now were worth each day over the last 7, 14 or 30 days at TCGplayer prices, ending with today. Hover or tap the line (or use ← →) for a day's value and the change since the start; **Show as a table** lists every day. Cards added or removed don't move the line, only prices do.
- **Card pages** show the TCGplayer price over the last 30 days as a graph, per finish, with the 3, 7 and 30-day change and the month's range.
- **Saved on this device** compares today's prices with the **last update**, **7 days**, **30 days** or **all time** (the oldest saved price). It shows how much the collection went up, down and net, and lists every printing that went **Up** or **Down**, with old → new price, % change, how many copies you have and which bags they're in. Sort by change per card, % change, or change × copies; hide small moves with the minimum change.
- **Binder advice** at the top: cards now worth more than the binder amount that are still in bags (**Put in the Binder**), and Binder cards that have dropped to the binder amount or less (**Take out of the Binder**). Rows are tagged **Binder it** / **Can leave the Binder** too.
- **The price has to hold**: a card is only suggested for the Binder (or out of it) once its price has stayed over (or under) the amount for **7 days** (Settings → Binder → "Only suggest moving a card once its price has held for"; 0 = right away), so a short spike or dip doesn't send cards back and forth. Each card in **Binder → To pull** says how long, e.g. "over $5.00 for 12 days"; cards that only just crossed are listed under **Waiting** ("over $5.00 for 2 days: could be a spike, wait 5 more days"). You can still move a waiting card yourself. It uses TCGplayer's daily prices for the last 30 days, or the prices saved on this device.
- After each daily update you get a message when a card **crosses** the binder amount (either way), and when cards went up by $1 or more, with a button to the right list.
- The history starts with the prices saved when your cards were added, so the first update already shows changes. **Update now** fetches prices that are more than 20 hours old.

## Spares

**Insights → Spares** lists copies beyond the ones you keep, for a trade binder, a sale or a friend. Copies in decks and cubes are in use and copies planned for decks you're building are set aside; of the rest you keep the most valuable ones (**Keep** none, 1, 2 or 4 of each card) and the cheapest are spare. Each card shows how many are spare out of how many you own (in decks, planned, kept) and where the spare copies are, with set, finish, language and price. Choose a minimum price per copy, include basic lands or not, filter by name; **Copy list** gives "3 Sol Ring · $1.20" lines for a trade post.

## Wishlist

**Wishlist** (sidebar, or More) keeps the cards you're looking for (plus, grouped by deck, the cards still to get for decks you're building), handy at a store: tap **Add a card**, pick the printing, finish, language and how many (and a note, like a price limit), or tap **Want** on any card's page. The list shows today's prices and the total, can be searched, and **Copy list** copies it as text (**Export .txt** saves it as a file).

- **Edit** on any wanted card changes its printing, finish, language, how many, the note, and whether it's for your wishlist or a deck you're building.
- **Any printing will do**: tick it (when adding or editing, or tap **Any printing will do** instead of picking a printing). The card shows as *Any printing* (the printing kept is just an example, for the price), your copied or exported list says just the card name, and **Got it** asks which printing and finish you got.
- **Select**: tick cards (or **All**), then **Copy**, **Export (.txt)** or **Remove** just those. Lines look like `1 Lightning Bolt (M10) 146 *F*`, or `1 Lightning Bolt` for any printing, which Moxfield, Archidekt, CubeCobra and stores' buylist tools all read. Wanted cards are never counted as yours: they stay out of search, bags, stats, values, exports and pull lists.

- **Plan a binder with cards you don't have yet**: on a binder page, tap an empty pocket and pick any card. It sits in that pocket faded, with a **Wanted** tag, so you can lay out a page the way you want it; you can drag it like any card. The binder shows e.g. "18 cards + 3 wanted"; wanted cards don't count towards its value.
- **Got it**: tap a wanted card (or Got it on the wishlist) when you have it. A card planned in a binder becomes yours in that pocket; anything else goes to your Inbox to be bagged. Adding the same card to that binder any other way (moving it in, an import) also drops it straight into its planned pocket.

## Selling cards

- **Sell** on each of a card's copies (on its page) records that you sold it and what for: the price (it starts at the market price), the date and a note (who to, where). For a **deal of several cards for one price**, select them in Search or in a bag (choose how many of each stack) and press **Sell** in the bar: the price is shared out over the cards by market value.
- Sold cards leave your collection (their bag, binder or deck) but are kept: **Insights → Sold** lists every sale with its cards, where they came from and the market value at the time, plus totals (all time, this year, against market; against what you paid when the cards have purchase prices). **Edit** changes a sale's price, date or note; **Put back** returns the cards to your Inbox. A card's page lists the copies of it you've sold.

## Precons & sets

**More → Precons & sets** (or the sidebar).

- **Precons**: every preconstructed deck MTGJSON lists (about 2,500: Commander precons, Archenemy, Planechase, Duel Decks, Challenger and Theme decks, Planeswalker decks, Jumpstart, Secret Lair drops, …), with how many of its cards you own as the **exact printings** (e.g. the Archenemy: Nicol Bolas Lightning Bolt, what you need to put the real product back together) and with **any printing**. By default only precons you own exact cards from are listed, most complete first; search by name or set code and filter by kind. Decks of one product (e.g. the four Commander decks of a year) are grouped with the product's total. A precon's page lists every card as ✓ exact, *other printing* (with the bags it's in) or missing, and makes a pull list of the exact printings or of any printing, copies the missing cards, or **Start building it** (a Commander deck you're building, planned with the precon's printings; nothing moves until you pull it out). Basic lands aren't counted unless you tick **Count basic lands**; schemes and planes count. The lists are rebuilt weekly when the site is published (`scripts/fetch-precons.mjs`).
- **Use a precon's printings** (on a deck's page and a bag's page): when you've added a precon's cards with the wrong printings, this puts them back on the precon's own: pick the precon (the ones sharing the most cards come first), see each change (set and number, and the foil commander foil), untick any you want to keep, and apply (one undo). Cards the precon doesn't have, like one you swapped in, stay as they are: run it again with that card's precon and untick the rest, or use **Printing** on its card page.
- **Sets**: every set you own a card from, with how many of its printings you have (each collector number once, the way Scryfall counts the set) and how many copies. A set's page shows all its cards with yours in color and the missing ones greyed out, the cost of the missing ones at today's prices, and **Copy missing cards**.

## Deck ideas

**More → Deck ideas** shows popular decks ranked by how many of their cards you already own.

- **Standard, Pioneer, Modern, Legacy, Vintage, Pauper**: every archetype on MTGGoldfish's full metagame page (around 60 a format), each with its latest list and when it was played, its share of the metagame and paper price.
- **Commander**: EDHREC average decks for the 100 most-built commanders.
- **All formats** puts every deck in one list. **Search** by a deck's name or by a card in it ("Sol Ring" finds every deck that plays it, saying how many copies); a search with nothing in one format offers to look in all of them. Type **any commander** to look up its EDHREC average deck live, or tap one of **Your other commanders** (legendary creatures you own).
- Sort by **most owned**, **fewest cards to go**, **cheapest to finish** (what the cards you're missing would cost at each card's cheapest paper printing, from Scryfall; shown on each deck as "$… to finish"), **newest lists first**, or **most played**. Basic lands aren't counted; sideboards count only if you tick **Count sideboards**. Any printing counts; cards that are out in a pull list don't.
- Open a deck to see every card with how many you have, **which bags they're in**, and the price of each card you're missing. Filter to **Have** or **Missing**, **Copy missing cards** for a shopping list, **Make pull list** to pull what you own (basics left out), or **Start building it** to make it a deck you're building (in My decks): every card is planned, your copies are found where they are and the rest go on your wishlist; nothing moves until you press Pull it all out.
- A card's page lists the popular decks that play it (**In popular decks**).

The lists (and card prices) are fetched by `scripts/fetch-decks.mjs` every Monday (the deploy workflow's weekly schedule) and on a manual run of the workflow, so they are at most a week old; other deploys republish the last lists. If a site can't be reached, the previous lists are kept. The app saves the last lists on the device, so they work offline. To get them for local development, run `node scripts/fetch-decks.mjs` (writes `public/decks/popular.json`, takes about 25 minutes).

## The Binder (valuable cards)

Cards worth more than an amount you choose (Settings → **Binder & scanning**, default **$5**, `0` turns it off) don't belong in a chaos-sorted bag. The price is the TCGplayer market price that Scryfall publishes, for the card's finish (foil price for foils).

- **Several binders**: Storage → **Binder** lists your physical binders; **New binder** adds one like a box: a name, the kind (**ring binder**, whose pages can be added or moved, or **fixed pages**, a zip or bound binder), pockets per page (any size from 1 × 1 to 10 × 10: 2 × 1, 3 × 3, 4 × 3, …), how many sheets (each has a front and a back page) and the sort. The first binder is the main one: imports send valuable cards there. Move cards into any binder from a card's page, search results or the To pull list.
- **Pages**: open a binder to flip through a digital copy of it. The default sort is the layout most collectors use: **color, then name**: White, Blue, Black, Red, Green, Multicolor (two-color pairs, then three-color, …), Colorless, then Lands (basics last), A–Z in each. Other sorts: color then mana value, card type, nonland / land, rarity, set, name, price, or order added (nothing ever shifts). On a wide screen the binder opens like a book (page 1 on the right, then 2–3, …; arrow keys turn pages). **Find a card** gives the page, pocket, row and column. Buttons jump to each section. Cards now worth the binder amount or less have an orange outline.
- **Cards keep their pockets.** Every binder card has a saved pocket. Taking a card out leaves that pocket empty and nothing else moves; a card going in fills a hole: first a gap in its own section (its color, …), then (ring binders) a new page at the back for a section that has no pages yet, then any gap, and only then the pocket after the last card. A stack that gets more copies gets more pockets; one that loses copies frees its last ones.
- **Card viewer**: tap a card on a binder page to see it big, with its page and pocket (row, column) and section; **Prev / Next** (or swipe, or ← →) go through the binder card by card in pocket order, skipping empty pockets. **Edit / change version** fixes the printing, finish, condition, language or count of that card (the card stays in its pocket; its other versions start loading as soon as the dialog opens and are remembered for half an hour, and if Scryfall is slow to answer it says so); **Card details** opens the card's page.
- **Full screen**: **Full screen** (or the **F** key) shows just the pages, as big as the screen allows (two pages side by side on a wide screen), with ‹ Page › at the top; swipe or use ← → to turn pages, and **Esc** or **F** to leave. On a computer, **Z** blows up the card under the mouse (both faces of a double-faced card); ← → then go to the previous or next card, and **Z**, **Esc** or a click put it back. This works outside full screen too.
- **Moving cards by hand**: drag a card to another pocket with the mouse; dropping it on a card swaps the two, and holding it over ‹ › turns the page. On a phone, tap **Move cards** first, then drag with your finger, or tap a card and then tap where it goes. While moving cards, a ring binder gets one extra empty page at the end. Every move can be undone. For a binder laid out your own way (by art, by theme, just because), pick **Custom (your own layout)** as its sort in **Setup**: nothing is ever sorted, **Re-arrange** only closes the gaps without changing your order, and new cards take the first empty pocket. In a sorted binder you can still move cards; Re-arrange would put them back in order.
- **Section order**: in a binder's Setup, move sections up or down (e.g. Multicolor or Lands first) for the color, color-then-mana-value, color-then-price, type, nonland/land and rarity sorts; **Back to the usual order** resets it. Saving a new order can lay the cards out in it straight away (ticked by default) or leave them where they are; a fixed binder's page plan follows the new order, each section keeping its number of pages.
- **Color, then price** sort: the color sections, most valuable card first in each.
- **The sort only lays a binder out**: the first time, and when you tap **Re-arrange…**. That asks what to re-arrange: **just the page you're on** (its cards in sort order, empty pockets moved to the end of the page), **just one section** (that section's cards sorted within its pages, closing up its gaps; other sections don't move), or **the whole binder** (every card laid out again). It says how many cards will change pockets before you confirm, and Undo puts them back. Changing the sort later doesn't move cards; it decides which section new cards belong to. Changing the pockets per page does lay the binder out again.
- **Ring binders**: when laid out, each section starts on a new page.
- **Fixed-page binders** (the pages can't move): the pages are **divided evenly** among the sections, e.g. 40 pages over 8 color sections = 5 pages each (leftover pages go to the first sections). Under **Pages per section** you can give a section more or fewer pages (the difference comes from the sections after it). Save the plan either laying the cards out in it, or keeping them where they are so only new cards follow it. Each section button shows its free pockets. When the binder is full, cards without a pocket are listed until a pocket frees up.
- **On import**, flagged cards go straight to the Binder and you are told which ones to pull from the stack first, by position.
- **More → Binder → To pull** lists flagged cards that are still in bags or the Inbox, grouped by bag in walking order (prices change, and older imports may predate the setting). Tick them, put them in the binder, tap **Move to Binder**. Bags that drop low are flagged as usual.
- **In the Binder** lists what is there and its value, and marks cards whose price has fallen to the threshold or below, so you can move them back to the Inbox for bagging.
- Search `is:binder`; pull lists can pick from the Binder, and **Return deck → Return to original bags** puts those cards back in the Binder.
- Prices are refreshed when cards are older than 7 days (Settings → Prices → Refresh prices).

## Bag health and consolidation

- **Mark full** (on a bag's page) keeps the bag full: imports and moves skip it, and it doesn't reopen when cards leave it, until you tap **Mark open**. (Bags that fill up during an import still reopen on their own when cards leave.)
- **Inbox order**: the Inbox lists cards in the order they went in (card 1 first, numbered like a bag), never A–Z, so the list matches your pile.
- **Bag the Inbox**: on the Inbox page, **Bag these cards…** (or select some first) places them exactly like an import: **Recommended bags**, **Auto-fill bags** from a starting position (preselected; it fills each open bag to capacity and opens new bags when it runs out), one **Existing bag**, or a **New bag** in a row you pick. It lists the physical steps ("Cards 1–13 → B1-R3-01 (new bag)", with the first and last card of each batch, in the Inbox's order), respects the bags-per-row limit, and one Undo puts everything back (new bags included).
- **Too full…** (on a bag's page), for a bag that's overstuffed, e.g. with sleeved cards: say how many cards fit, counted from the front, and the rest come out of the back, either into **the next bags with room** (filling each in walking order, then the Inbox) or straight to **the Inbox**. It lists exactly what to do ("Take cards #51–#59 to the back of B1-R1-05"), can keep the bag marked full, and can remember the smaller number as the bag's capacity. One Undo puts it all back.

- Fill levels: **Empty** (0), **Low** (below 30%), **Nearly full** (90%+), **Full** (at capacity) — thresholds are editable in Settings.
- Cards that are out with a deck still **reserve** their space (shown as a lighter segment on fill bars) unless you turn that off.
- When an action drops a bag below Low you get a toast — "B1-R2-07 is low (12/50). Consolidate?" — that opens the plan.
- **Consolidate** (Storage or More) proposes whole-bag moves with the fewest physical moves, preferring the same row, then the same box, never overfilling and never using reserved space. Apply steps one at a time (each can be undone). Emptied bags can be kept as **empty & reusable** (the default suggestion — labels stay valid), deleted, or the row can be renumbered (with the label changes listed and printable).

## Data safety

- **Settings → Export backup** saves the whole database (including cached card data) as one JSON file with a schema version. **Import backup** asks for confirmation and lets you **Replace** or **Merge**.
- **Export Moxfield CSV** / **Export ManaBox CSV** so you're never locked in.
- A reminder appears after 5 imports or 14 days without a backup.
- **Undo** covers deletes, moves, quantity changes, pulls, consolidation steps and imports (last 50 actions under More → Undo history; imports can also be undone from Import history at any time).
- Bagkeeper asks the browser for **persistent storage** on first run; Settings shows whether it was granted and how much space is used.
- **Settings → Refresh prices** re-fetches cached cards older than 7 days.

---

## Deploying

The app is a static site (hash routing, no server). Any static host works.

### GitHub Pages (workflow included)

1. Push this project to a GitHub repository (default branch `main`).
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. (Optional, for sync) **Settings → Secrets and variables → Actions → New repository secret**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
4. Push to `main` (or run the workflow manually). `.github/workflows/deploy-pages.yml` lints, tests, builds with `BASE_PATH=/<repo>/` and publishes to `https://<user>.github.io/<repo>/`.

### Netlify

New site → import the repository. `netlify.toml` already sets the build command (`npm run build`) and publish directory (`dist`). For sync, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Site configuration → Environment variables**, then redeploy.

### Vercel

New project → import the repository. `vercel.json` sets the build (`npm run build`, output `dist`). For sync, add the two `VITE_SUPABASE_*` variables under **Settings → Environment Variables**, then redeploy.

For a manual deploy anywhere: `npm run build` and upload the `dist/` folder. If the site lives in a sub-folder, build with `BASE_PATH=/sub-folder/ npm run build`.

---

## Share links

**More → Share** (or **Share** on a binder's page) makes a link a friend can open without signing in or having the app set up.

- Share **your whole collection** or **one binder**, with a title and an optional note. Choose whether to show prices and (for the collection) cards that are in your decks.
- The friend sees a read-only copy: a binder page by page, pockets and empty pockets as in yours, or the collection as a searchable picture grid with color filters and sorting by name, price or set. Tapping a card opens it big with its set, number, finish, language and price; **‹ ›**, the arrow keys or a swipe go to the card before or after it (in a binder, pocket by pocket, turning the page as it goes), and **On Scryfall** opens its page (Ctrl/⌘-click a card to go straight there).
- Only card names, printings, quantities, finishes, languages and prices are shared: nothing about bags, boxes, tags, notes or your account.
- A link shows the cards as they were when you made it. **Update** replaces the copy with your cards as they are now (same link); the delete button stops the link working.
- Links are long random tokens. Nobody can list or browse shares; a share opens only with its exact link.

**One-time setup:** share links need the `shares` table in your Supabase project. The Share page shows the steps the first time: **Copy the SQL** (it's `supabase/migrations/002_shares.sql`), open your project's SQL editor, paste, Run. You must be signed in to Cloud sync to make links.

## Set up sync (optional)

Sync keeps your phone and computer showing the same collection. The app stays local-first: everything works offline and signed out, and changes are pushed/pulled when you're online.

1. **Create a free Supabase project** at [supabase.com](https://supabase.com) (New project → pick a name, password and region).
2. **Run the migration**: in the Supabase dashboard open **SQL Editor → New query**, paste the contents of [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql) and click **Run**. It creates one table per synced store (`boxes`, `bags`, `entries`, `pull_lists`, `import_batches`, `settings`, `history`) with Row Level Security so each user can only read and write their own rows, indexes on `(user_id, updated_at)`, a last-write-wins guard trigger, and Realtime publication.
3. **Email sign-in** is enabled by default (**Authentication → Sign In / Providers → Email**). The app signs in with **email + password** (works the same in every browser and in an installed home-screen app) or, alternatively, an email link.
4. **Add your site URL to the redirect list**: **Authentication → URL Configuration** — set **Site URL** to your deployed URL (e.g. `https://you.github.io/bagkeeper/`) and add it (plus `http://localhost:5173/` for development) to **Redirect URLs**.
5. **Run `supabase/migrations/003_multi_user.sql`** the same way (after `002_shares.sql`). It keys every row by account, adds **Delete my account** (Settings → Cloud sync) and limits share links to 100 per account. Safe to run again. For other people to sign up, set up custom SMTP (**Authentication → Emails**): Supabase's built-in email only sends a few emails an hour.
6. **Copy the keys**: **Project Settings → API** (or **Connect**) → copy the **Project URL** and the **anon / publishable key**.
7. Put them in a `.env` file in the project root (copy `.env.example`):

   ```bash
   VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJhbGciOi...
   ```

   and add the same two variables to your hosting provider (GitHub repository secrets, Netlify or Vercel environment variables), then rebuild/redeploy. Without them, sync features are simply hidden.
8. In the app: **Settings → Cloud sync → Email + password**. Tap **Create account** once, confirm the email (the link can open in any browser), then **Sign in** on each device with the same email and password. The first sign-in on a device that already has data asks whether to **Upload this device's data**, **Replace with cloud data**, or **Merge**. Sign in on your other device with the same email.

How it works: every local change is stamped and queued in an outbox; the outbox is pushed in batches (about 2 seconds after a change, on focus and on reconnect), changes are pulled by `updated_at` cursor, and Supabase Realtime triggers an immediate pull on your other devices. Conflicts are resolved **last write wins per row**; deletes travel as tombstones and are cleaned up after 30 days. Card data (`cardCache`) isn't synced — each device fetches it from Scryfall by ID. The status pill in the header shows Synced / Syncing… / Offline, changes pending / Error (tap to retry). On a device that has synced before but is now signed out, it shows **Not syncing · sign in** (with how many changes are waiting): changes made there are kept and sent as soon as you sign in again. Sign-in reads exactly what's in the fields (so a phone's password autofill works), says what's missing instead of doing nothing, and has **Forgot password?** (or change the password from a device that is still signed in: Settings → Cloud sync). If sync couldn't start when the app opened (e.g. offline), it tries again when you're back online, switch back to the app, or sign in.

**Several people, one app**: any number of people can have their own account (each signs up with their own email); every account only ever sees its own cards (row-level security in Supabase). Each account's settings are stored under that account in the cloud. On a shared device, the app remembers whose collection is on it: if someone else signs in there, they're asked to **switch the device to their collection** (the other person's cards stay in that person's cloud) or sign out; one account's cards are never merged or uploaded into another. **Sign out** asks whether to keep your collection on the device (your own phone) or remove it (a shared or borrowed device).

---

## Install it as an app

**Android (Chrome):** open the site, then tap the **⋮ menu → Add to Home screen / Install app**. It opens full-screen and works offline.

**iPhone / iPad (Safari):** open the site in Safari, tap **Share → Add to Home Screen**, then **Add**. Launch it from the home screen icon.

**Desktop (Chrome/Edge):** click the install icon in the address bar.

After the first load the app shell is cached, and card images you've viewed stay available offline.

---

## Project structure

```
src/
  db/          Dexie schema, write layer (outbox + undo history), repositories, backup/CSV export
  import/      parsers (ManaBox, Delver, Moxfield, text, generic), detector, auto-fill allocator, tests, __fixtures__
  scryfall/    rate-limited client (100 ms spacing, retry/backoff), batch resolver, card cache
  search/      query parser + matcher, fuzzy name index, search engine, tests
  pull/        decklist matching, walking-order pick lists, return planning, tests
  storage/     bag health (fill status, thresholds) and planner (recommendations, consolidation), tests
  sync/        Supabase client, sync engine (outbox push, cursor pull, realtime), LWW merge, tests
  features/    screens: search, browse, card, import, storage, bag, labels, pull, stats, settings, onboarding
  components/  shared UI (CardImage, BagLabel, FilterChips, Carousel, VirtualList, Dialog, Toast, …)
  lib/         ids, labels, formatting, text helpers, downloads
supabase/migrations/001_init.sql, 002_shares.sql, 003_multi_user.sql
```

See [DECISIONS.md](DECISIONS.md) for the judgment calls made while building.
