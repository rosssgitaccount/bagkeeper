export interface ScryfallImageUris {
  small?: string;
  normal?: string;
  large?: string;
  png?: string;
  art_crop?: string;
  border_crop?: string;
}

export interface ScryfallCardFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  colors?: string[];
  image_uris?: ScryfallImageUris;
}

export interface ScryfallCard {
  object: 'card';
  id: string;
  oracle_id?: string;
  name: string;
  lang?: string;
  set: string;
  set_name: string;
  collector_number: string;
  rarity: string;
  colors?: string[];
  color_identity?: string[];
  mana_cost?: string;
  cmc?: number;
  type_line?: string;
  oracle_text?: string;
  image_uris?: ScryfallImageUris;
  card_faces?: ScryfallCardFace[];
  prices?: Record<string, string | null>;
  legalities?: Record<string, string>;
  layout: string;
  finishes?: string[];
  /** Card frame year ('1993', '1997', '2003', '2015', 'future'), border and frame effects (showcase, extended art…). */
  frame?: string;
  border_color?: string;
  frame_effects?: string[];
  full_art?: boolean;
  promo?: boolean;
  promo_types?: string[];
  reprint?: boolean;
  textless?: boolean;
  released_at?: string;
}

export type CardIdentifier =
  | { id: string }
  | { set: string; collector_number: string }
  | { name: string; set?: string };

export interface CollectionResponse {
  object: 'list';
  not_found: CardIdentifier[];
  data: ScryfallCard[];
}

export interface ScryfallList<T> {
  object: 'list';
  has_more?: boolean;
  next_page?: string;
  total_cards?: number;
  data: T[];
}

export interface ScryfallSet {
  code: string;
  name: string;
  icon_svg_uri?: string;
  released_at?: string;
  set_type?: string;
  /** Printings in the set. */
  card_count?: number;
  digital?: boolean;
  parent_set_code?: string;
}
