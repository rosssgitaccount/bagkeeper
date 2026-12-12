// Core data model for Bagkeeper. All synced rows use UUID ids and an updatedAt (ms epoch) stamp.

export type Finish = 'nonfoil' | 'foil' | 'etched';
export type Condition = 'NM' | 'LP' | 'MP' | 'HP' | 'DMG';
/** 'wish': a card you want but don't have (wishlist, or a planned binder pocket); never counted as owned. */
export type LocationType = 'bag' | 'inbox' | 'out' | 'binder' | 'wish' | 'sold';
export type BoxType = 'monster3200' | 'shoebox1600' | 'box800' | 'custom';
export type BagStatus = 'open' | 'full' | 'reserved';

export const CONDITIONS: Condition[] = ['NM', 'LP', 'MP', 'HP', 'DMG'];
export const FINISHES: Finish[] = ['nonfoil', 'foil', 'etched'];

export const INBOX_ID = 'inbox';
/** locationId of wishes that aren't planned in a binder (planned ones use the binder's id). */
export const WISHLIST_ID = 'wishlist';
/** The single binder that holds valuable cards kept out of the bag system. */
export const BINDER_ID = 'binder';

export interface Box {
  id: string;
  /** Number used in labels: B{number}. */
  number: number;
  name: string;
  type: BoxType;
  rows: number;
  /** Bags that fit in one row of this box. Undefined = the default from Settings; 0 = no limit. */
  bagsPerRow?: number;
  /** Rows that hold a different number of bags (e.g. thick bags): row number → bags; 0 = no limit. Overrides bagsPerRow for that row. */
  rowBags?: Record<string, number>;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Bag {
  id: string;
  boxId: string;
  row: number;
  position: number;
  nickname?: string;
  /** Per-bag capacity override. Undefined means use the global default. */
  capacity?: number;
  status: BagStatus;
  /** Marked full by hand: stays full when cards leave it (imports skip it) until marked open. */
  keepFull?: boolean;
  /** Set when a bag was emptied (e.g. by consolidation) and kept as reusable. */
  reusable?: boolean;
  /** When every card in the bag was last checked one by one (ms epoch). */
  lastCheckedAt?: number;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Entry {
  id: string;
  scryfallId: string;
  locationType: LocationType;
  /** Bag id, INBOX_ID, pull list id when out; for a wish, WISHLIST_ID or the binder it's planned in. */
  locationId: string;
  quantity: number;
  finish: Finish;
  condition: Condition;
  language: string;
  tags: string[];
  addedAt: number;
  updatedAt: number;
  importBatchId?: string;
  purchasePrice?: number;
  notes?: string;
  /** Only for entries that are out: where the copies came from (used by Return deck and reserved space). */
  originLocationType?: LocationType;
  originLocationId?: string;
  /**
   * Physical order inside a bag (or the Binder: pocket order): higher = further back. Set when a stack enters a bag (imports place
   * cards in stack order; anything added later goes to the back). Undefined outside bags / older data.
   */
  bagSeq?: number;
  /**
   * When this stack was last checked card by card (ms epoch). 0 = needs checking again (e.g. a new
   * copy was added to it). Undefined on older data: then the bag's lastCheckedAt decides.
   */
  checkedAt?: number;
  /** Binder pockets this stack sits in (0-based, page × pockets per page + pocket); one per copy, or one for the stack. */
  binderSlots?: number[];
  /** A move you still have to do by hand (a task); applied when you confirm the card has been moved. */
  pendingMove?: PendingMove;
  /** For a wish: any printing will do (the printing saved is just an example). */
  anyPrinting?: boolean;
  /** For sold cards (locationType 'sold', locationId = the sale): what they went for. */
  sale?: SaleInfo;
}

/** A sale you recorded: one card, or several in one deal for one price. */
export interface SaleInfo {
  /** When it was sold (ms epoch). */
  at: number;
  /** This stack's share of the deal (all its copies together), in your currency. */
  price: number;
  /** The whole deal: its price and how many cards were in it. */
  dealTotal: number;
  dealCards: number;
  /** Market price of this stack when it was sold (all its copies). */
  market?: number;
  currency: string;
  /** Who bought it, where, … */
  note?: string;
  /** Where the copies were (bag label, binder, deck). */
  from?: string;
}

export interface PendingMove {
  destType: LocationType;
  destId: string;
  quantity: number;
  at: number;
}

export interface CardFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  image_uris?: ImageUris;
}

export interface ImageUris {
  small?: string;
  normal?: string;
  large?: string;
  art_crop?: string;
}

/** Prices as they were at one moment (kept on this device each time prices are updated). */
export interface PricePoint {
  at: number;
  prices: CachedCard['prices'];
}

export interface CachedCard {
  id: string;
  oracle_id?: string;
  name: string;
  set: string;
  set_name: string;
  collector_number: string;
  rarity: string;
  colors: string[];
  color_identity: string[];
  mana_cost?: string;
  cmc: number;
  type_line: string;
  oracle_text?: string;
  image_uris?: ImageUris;
  card_faces?: CardFace[];
  prices: { usd?: string | null; usd_foil?: string | null; usd_etched?: string | null; eur?: string | null; eur_foil?: string | null };
  legalities?: Record<string, string>;
  layout: string;
  lang?: string;
  finishes?: string[];
  /** Card frame year ('1993', '1997', '2003', '2015', 'future'), border and frame effects (showcase, extended art…). */
  frame?: string;
  border_color?: string;
  frame_effects?: string[];
  full_art?: boolean;
  /** Promo printing, its kinds (serialized, prerelease, …), reprint and textless. Undefined on cards cached before these were kept. */
  promo?: boolean;
  promo_types?: string[];
  reprint?: boolean;
  textless?: boolean;
  released_at?: string;
  fetchedAt: number;
  /** Earlier prices, oldest first (the current ones are `prices` at `fetchedAt`). */
  priceHistory?: PricePoint[];
}

export type ImportSource = 'manabox' | 'delver' | 'moxfield' | 'text' | 'generic' | 'quickadd' | 'demo';

export interface ImportedEntryRef {
  entryId: string;
  quantity: number;
  /** True if the import created the row, false if it merged into an existing one. */
  created: boolean;
}

export interface ImportBatch {
  id: string;
  source: ImportSource;
  filename?: string;
  date: number;
  counts: { lines: number; cards: number; unresolved: number; skipped: number; binder?: number };
  targetBagIds: string[];
  targetMode: string;
  /** Plain-language split instructions shown after the import. */
  instructions?: string[];
  entries: ImportedEntryRef[];
  createdBagIds: string[];
  undone?: boolean;
  updatedAt: number;
}

export interface PullPick {
  id: string;
  lineIndex: number;
  name: string;
  scryfallId: string;
  sourceEntryId: string;
  locationType: LocationType;
  locationId: string;
  finish: Finish;
  condition: Condition;
  language: string;
  quantity: number;
  pulled: boolean;
  /** Quantity actually moved out when pulled (may be lower if the source shrank). */
  pulledQuantity?: number;
}

export interface PullLineState {
  quantity: number;
  name: string;
  setCode?: string;
  collectorNumber?: string;
  finish?: Finish;
  found: number;
}

export interface PullList {
  id: string;
  /** 'deck': a deck you keep built (My decks); its cards are out in it. Undefined = a pull list. */
  kind?: 'pull' | 'deck';
  name: string;
  /** Decks only: format, e.g. Commander. */
  format?: string;
  /** Decks only: the commander(s) chosen for EDHREC suggestions (else the decklist's Commander section). */
  commander?: string[];
  notes?: string;
  createdAt: number;
  updatedAt: number;
  decklist: string;
  exactPrinting: boolean;
  ignoreBasics: boolean;
  lines: PullLineState[];
  picks: PullPick[];
  missing: { quantity: number; name: string }[];
  status: 'active' | 'returned';
  returnedAt?: number;
}

/** A physical binder: its pocket layout, kind, size and how cards are sorted in it. */
export interface BinderDef {
  id: string;
  name: string;
  /** Pockets across and down each page (2 × 1, 3 × 3, …). */
  cols: number;
  rows: number;
  /** 'ring': pages can be added or moved. 'fixed': zip / bound binder whose pages can't move. Unset = not asked yet. */
  type?: 'ring' | 'fixed';
  /** Sheets (each has a front and a back page). 0 = not set. */
  sheets: number;
  sort: BinderSort;
  stackCopies: boolean;
  /** Ring binders: start each section on a new page. */
  sectionPages: boolean;
  /** Your order for the sections (e.g. Multicolor or Lands first). Sections not listed keep their usual place after these. */
  sectionOrder?: string[];
  /** Fixed binders: the page budget per section. */
  plan?: BinderPlan;
  notes?: string;
  createdAt: number;
}

/** Pages for each section of a fixed-page binder, planned once so cards don't shift between sections. */
export interface BinderPlan {
  sort: BinderSort;
  cols: number;
  rows: number;
  sheets: number;
  stackCopies: boolean;
  sections: { label: string; pages: number }[];
  at: number;
}

export type BinderSort = 'color' | 'color-cmc' | 'color-price' | 'type' | 'land' | 'rarity' | 'set' | 'name' | 'price' | 'added' | 'custom';

export type Currency = 'USD' | 'EUR' | 'CAD';

export interface SavedView {
  id: string;
  name: string;
  query: string;
  filters: BrowseFilters;
  sort: SortKey;
  /** The Browse form's advanced fields (rules text, Scryfall tags, …); see search/advanced.ts. */
  advanced?: import('../search/advanced').AdvancedFilters;
}

export type SortKey = 'relevance' | 'name' | 'price' | 'cmc' | 'color' | 'set' | 'added' | 'location';

export interface BrowseFilters {
  colors: string[]; // W U B R G C M
  types: string[];
  rarities: string[];
  sets: string[];
  finishes: Finish[];
  tags: string[];
  priceBands: string[]; // lt1 | 1to5 | 5to20 | gt20
}

export const EMPTY_FILTERS: BrowseFilters = {
  colors: [],
  types: [],
  rarities: [],
  sets: [],
  finishes: [],
  tags: [],
  priceBands: [],
};

export interface Settings {
  id: string;
  defaultCapacity: number;
  labelFormat: string;
  lowPct: number;
  nearlyFullPct: number;
  countPulledAsInBag: boolean;
  currency: Currency;
  cadMultiplier: number;
  /** Default bags per row for boxes without their own limit. 0 = unlimited. */
  maxBagsPerRow: number;
  /** Cards worth more than this (USD, TCGplayer market via Scryfall) belong in the binder. 0 = off. */
  binderThreshold: number;
  /** A card is only suggested for (or out of) the binder once its price has stayed over (or under) the amount this many days. 0 = right away. */
  binderHoldDays: number;
  /** Prices of at least this (USD) are highlighted when checking bags. 0 = off. */
  sleeveThreshold: number;
  /** Binder pages: pockets across and down (3 × 3 = 9-pocket pages). */
  binderCols: number;
  binderRows: number;
  /** Sheets in the binder (each has a front and a back page). 0 = not set. */
  binderSheets: number;
  /** How cards are sorted into the binder pockets (default: color sections, A–Z). */
  binderSort: BinderSort;
  /** Start each section (color, type, …) on a new page. */
  binderSectionPages: boolean;
  /** Your physical binders (the first, id 'binder', is the main one valuable cards go to). Older data: built from the binder* fields above. */
  binders?: BinderDef[];
  /** Put every copy of a card in one pocket instead of one pocket per copy. */
  binderStackCopies: boolean;
  /** Update the prices of cards you own once a day (when the app is open and online). */
  autoUpdatePrices: boolean;
  /**
   * How the physical stack relates to the scan list. 'reversed': each scanned card goes face-down on a
   * new pile, so the last card scanned ends up on top. 'scan': the first card scanned is on top.
   */
  stackOrder: 'reversed' | 'scan';
  savedViews: SavedView[];
  columnMappings: Record<string, Record<string, string>>;
  updatedAt: number;
}

export interface HistoryChange {
  table: SyncedTable;
  id: string;
  before: unknown | null;
}

export interface HistoryItem {
  id: string;
  at: number;
  label: string;
  kind: string;
  changes: HistoryChange[];
  undone?: boolean;
  updatedAt: number;
}

export interface OutboxItem {
  /** `${table}:${rowId}` so repeated writes to one row collapse into a single push. */
  key: string;
  table: SyncedTable;
  rowId: string;
  updatedAt: number;
  deleted: boolean;
}

export interface Tombstone {
  key: string;
  table: SyncedTable;
  rowId: string;
  deletedAt: number;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export const SYNCED_TABLES = ['boxes', 'bags', 'entries', 'pullLists', 'importBatches', 'settings', 'history'] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** Fixed UUID for the single settings row so it syncs as one row. */
export const SETTINGS_ID = '00000000-0000-4000-8000-000000000001';

export const DEFAULT_LABEL_FORMAT = 'B{box}-R{row}-{pos2}';

export function defaultSettings(): Settings {
  return {
    id: SETTINGS_ID,
    defaultCapacity: 50,
    labelFormat: DEFAULT_LABEL_FORMAT,
    lowPct: 30,
    nearlyFullPct: 90,
    countPulledAsInBag: true,
    currency: 'USD',
    cadMultiplier: 1.38,
    maxBagsPerRow: 0,
    binderThreshold: 5,
    binderHoldDays: 7,
    sleeveThreshold: 2,
    autoUpdatePrices: true,
    binderCols: 3,
    binderRows: 3,
    binderSheets: 0,
    binderSort: 'color',
    binderSectionPages: true,
    binderStackCopies: false,
    stackOrder: 'reversed',
    savedViews: [],
    columnMappings: {},
    updatedAt: 0,
  };
}
