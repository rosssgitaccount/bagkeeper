import { db } from '../../db/db';
import { addToLocation, createBox, getSettings } from '../../db/repo';
import { write } from '../../db/write';
import { scryfall, type ScryfallClient } from '../../scryfall/client';
import { cacheScryfallCards } from '../../scryfall/cache';
import { uuid } from '../../lib/ids';
import type { Bag, Finish } from '../../db/types';
import { INBOX_ID } from '../../db/types';

/** ~150 real, well-known cards across colors, types and rarities. */
export const DEMO_CARDS = [
  'Lightning Bolt', 'Counterspell', 'Sol Ring', 'Llanowar Elves', 'Swords to Plowshares', 'Dark Ritual', 'Giant Growth', 'Shock', 'Opt', 'Brainstorm',
  'Path to Exile', 'Negate', 'Murder', 'Cultivate', "Kodama's Reach", 'Arcane Signet', 'Command Tower', 'Birds of Paradise', 'Rhystic Study', 'Smothering Tithe',
  'Cyclonic Rift', 'Ragavan, Nimble Pilferer', 'Thoughtseize', 'Chain Lightning', 'Lightning Strike', 'Abrade', 'Play with Fire', 'Fable of the Mirror-Breaker', 'Delver of Secrets', 'Fire // Ice',
  'Borrowing 100,000 Arrows', 'Serra Angel', 'Shivan Dragon', 'Llanowar Wastes', 'Evolving Wilds', 'Terramorphic Expanse', 'Lightning Helix', 'Electrolyze', 'Mana Leak', 'Remand',
  'Doom Blade', 'Go for the Throat', 'Fatal Push', 'Disfigure', 'Duress', 'Ponder', 'Preordain', 'Faithless Looting', 'Tormenting Voice', 'Wrath of God',
  'Day of Judgment', 'Damnation', 'Pyroclasm', 'Anger of the Gods', 'Beast Within', 'Nature\'s Claim', 'Naturalize', 'Disenchant', 'Swords of Doom and Disaster', 'Mind Stone',
  'Fellwar Stone', 'Commander\'s Sphere', 'Thought Vessel', 'Wayfarer\'s Bauble', 'Lightning Greaves', 'Swiftfoot Boots', 'Skullclamp', 'Solemn Simulacrum', 'Burnished Hart', 'Wurmcoil Engine',
  'Elvish Mystic', 'Fyndhorn Elves', 'Sakura-Tribe Elder', 'Wood Elves', 'Eternal Witness', 'Reclamation Sage', 'Acidic Slime', 'Craterhoof Behemoth', 'Avenger of Zendikar', 'Rampant Growth',
  'Farseek', 'Nature\'s Lore', 'Three Visits', 'Harmonize', 'Beast Whisperer', 'Goblin Guide', 'Monastery Swiftspear', 'Young Pyromancer', 'Goblin Bombardment', 'Krenko, Mob Boss',
  'Purphoros, God of the Forge', 'Torbran, Thane of Red Fell', 'Dragon\'s Rage Channeler', 'Snapcaster Mage', 'Brazen Borrower', 'Thing in the Ice', 'Spellseeker', 'Mystic Remora', 'Fact or Fiction', 'Dig Through Time',
  'Treasure Cruise', 'Mulldrifter', 'Sower of Temptation', 'Phantasmal Image', 'Clone', 'Dark Confidant', 'Bloodghast', 'Gravecrawler', 'Phyrexian Arena', 'Sign in Blood',
  'Night\'s Whisper', 'Village Rites', 'Viscera Seer', 'Blood Artist', 'Zulaport Cutthroat', 'Grave Pact', 'Dictate of Erebos', 'Animate Dead', 'Reanimate', 'Exhume',
  'Thalia, Guardian of Thraben', 'Stoneforge Mystic', 'Mother of Runes', 'Esper Sentinel', 'Land Tax', 'Enlightened Tutor', 'Wrath of the Skies', 'Elspeth, Sun\'s Champion', 'Teferi, Hero of Dominaria', 'Oko, Thief of Crowns',
  'Liliana of the Veil', 'Chandra, Torch of Defiance', 'Garruk Wildspeaker', 'Jace, the Mind Sculptor', 'Atraxa, Praetors\' Voice', 'Edgar Markov', 'Prossh, Skyraider of Kher', 'Kenrith, the Returned King', 'Golos, Tireless Pilgrim', 'Omnath, Locus of Creation',
  'Breeding Pool', 'Steam Vents', 'Sacred Foundry', 'Overgrown Tomb', 'Watery Grave', 'Hallowed Fountain', 'Godless Shrine', 'Temple Garden', 'Stomping Ground', 'Blood Crypt',
  'Reliquary Tower', 'Bojuka Bog', 'Strip Mine', 'Ancient Tomb', 'Urborg, Tomb of Yawgmoth', 'Cavern of Souls', 'Mutavault', 'Field of the Dead', 'Island', 'Mountain',
];

const QTY_PATTERN = [4, 3, 4, 2, 4, 1, 4, 3, 2, 4, 1, 4];
/** How full each of the 12 demo bags is (share of capacity): mostly healthy, a few low, one empty. */
const BAG_FILL = [1, 0.93, 0.85, 0.96, 0.77, 0.24, 0.16, 0.88, 1, 0.53, 0.12, 0];

export async function loadDemoData(onProgress: (msg: string) => void, client: ScryfallClient = scryfall): Promise<{ cards: number; bags: number }> {
  onProgress('Looking up demo cards on Scryfall…');
  const res = await client.collection(
    DEMO_CARDS.map((name) => ({ name: name.split(' // ')[0] })),
    (d, t) => onProgress(`Looking up demo cards on Scryfall… ${d}/${t}`),
  );
  const cards = await cacheScryfallCards(res.data);
  if (!cards.length) throw new Error('Scryfall returned no cards. Are you online?');
  onProgress('Creating boxes and bags…');
  const capacity = (await getSettings()).defaultCapacity;
  const BAG_TARGETS = BAG_FILL.map((f) => Math.round(f * capacity));
  // Reuse an empty Monster box (e.g. the one onboarding created) so the demo has exactly two boxes.
  const existing = await db.boxes.toArray();
  const bagBoxIds = new Set((await db.bags.toArray()).map((b) => b.boxId));
  const reusable = existing.find((b) => !bagBoxIds.has(b.id) && b.rows >= 2);
  const box1 = reusable ?? (await createBox({ type: 'monster3200', rows: 4 }));
  const box2 = await createBox({ type: 'shoebox1600', rows: 2 });
  const units: { cardIndex: number }[] = [];
  cards.forEach((_, i) => {
    for (let q = 0; q < QTY_PATTERN[i % QTY_PATTERN.length]; q++) units.push({ cardIndex: i });
  });
  const batchId = uuid();
  let placed = 0;
  await write(
    async (w) => {
      const bags: Bag[] = [];
      for (let i = 0; i < BAG_TARGETS.length; i++) {
        const inFirst = i < 8;
        const bag: Bag = {
          id: uuid(),
          boxId: inFirst ? box1.id : box2.id,
          row: inFirst ? Math.floor(i / 4) + 1 : Math.floor((i - 8) / 2) + 1,
          position: inFirst ? (i % 4) + 1 : ((i - 8) % 2) + 1,
          status: BAG_TARGETS[i] >= capacity ? 'full' : 'open',
          createdAt: w.now,
          updatedAt: w.now,
          nickname: i === 0 ? 'Staples' : undefined,
        };
        await w.put('bags', bag);
        bags.push(bag);
      }
      let u = 0;
      for (let i = 0; i < bags.length; i++) {
        for (let n = 0; n < BAG_TARGETS[i] && u < units.length; n++, u++) {
          const card = cards[units[u].cardIndex];
          const finish: Finish = u % 17 === 0 && card.finishes?.includes('foil') ? 'foil' : 'nonfoil';
          await addToLocation(w, { scryfallId: card.id, finish, condition: u % 23 === 0 ? 'LP' : 'NM', language: 'en', importBatchId: batchId, tags: u % 29 === 0 ? ['trade'] : [] }, 1, 'bag', bags[i].id);
          placed++;
        }
      }
      for (; u < units.length; u++) {
        await addToLocation(w, { scryfallId: cards[units[u].cardIndex].id, finish: 'nonfoil', condition: 'NM', language: 'en', importBatchId: batchId }, 1, 'inbox', INBOX_ID);
        placed++;
      }
    },
    { label: 'Load demo data', kind: 'import' },
  );
  onProgress('');
  return { cards: placed, bags: BAG_TARGETS.length };
}
