// Shared by the Pages function and the classic Forge engine. See public/ravenloft-forge/SRD.md.
// Class tables and spell list metadata adapted from SRD 5.2.1, CC BY 4.0.
export const rules = (() => {
  const paths = {
    Paladin: ['Oath of Devotion', 'Oath of Vengeance'], Wizard: ['Evoker'],
    Bard: ['College of Glamour'], Monk: ['Warrior of Mercy'], Warlock: ['Fiend Patron']
  };
  const supports = s => Object.hasOwn(paths, s.cls) && paths[s.cls].includes(s.subclass);
  const full = [
    [2], [3], [4,2], [4,3], [4,3,2], [4,3,3], [4,3,3,1], [4,3,3,2], [4,3,3,3,1], [4,3,3,3,2],
    [4,3,3,3,2,1], [4,3,3,3,2,1], [4,3,3,3,2,1,1], [4,3,3,3,2,1,1], [4,3,3,3,2,1,1,1],
    [4,3,3,3,2,1,1,1], [4,3,3,3,2,1,1,1,1], [4,3,3,3,3,1,1,1,1], [4,3,3,3,3,2,1,1,1], [4,3,3,3,3,2,2,1,1]
  ];
  const prepared = {
    Paladin: [2,3,4,5,6,6,7,7,9,9,10,10,11,11,12,12,14,14,15,15],
    Bard: [4,5,6,7,9,10,11,12,14,15,16,16,17,17,18,18,19,20,21,22],
    Wizard: [4,5,6,7,9,10,11,12,14,15,16,16,17,18,19,21,22,23,24,25],
    Warlock: [2,3,4,5,6,7,8,9,10,10,11,11,12,12,13,13,14,14,15,15]
  };
  const invocations = [1,3,3,3,5,5,6,6,7,7,7,8,8,8,9,9,9,10,10,10];
  const laterInvocations = {
    'Whispers of the Grave': [7, 'Speak with the dead without spending slots.'],
    'Gift of the Protectors': [9, 'Protect a signatory of your book from falling in battle.', 'Pact of the Tome'],
    Lifedrinker: [9, 'Draw vitality from a pact weapon strike.', 'Pact of the Blade'],
    'Visions of Distant Realms': [9, 'Scout at will with an arcane eye.'],
    'Devouring Blade': [12, 'Strike a third time with your pact weapon.', 'Thirsting Blade'],
    'Witch Sight': [15, 'See through deception with short-range Truesight.']
  };
  // The picker and the builder must exclude the same grants at the target
  // level. Keep the source labels for the play sheet and innate spell blocks.
  const elven = {
    Drow: ['Dancing Lights', 'Faerie Fire', 'Darkness'],
    'High Elf': ['Prestidigitation', 'Detect Magic', 'Misty Step'],
    'Wood Elf': ['Druidcraft', 'Longstrider', 'Pass without Trace']
  };
  const fiendish = {
    Abyssal: ['Poison Spray', 'Ray of Sickness', 'Hold Person'],
    Chthonic: ['Chill Touch', 'False Life', 'Ray of Enfeeblement'],
    Infernal: ['Fire Bolt', 'Hellish Rebuke', 'Darkness']
  };
  function speciesGrants({ species, speciesChoice = {} }, level) {
    const { lineage, legacy } = speciesChoice;
    const out = [];
    function add(source, ...names) {
      for (const name of names) out.push({ name, source });
    }
    const count = level >= 5 ? 3 : level >= 3 ? 2 : 1;
    if (species === 'Aasimar') add(species, 'Light');
    if (species === 'Elf' && Object.hasOwn(elven, lineage)) add('Elven Lineage', ...elven[lineage].slice(0, count));
    if (species === 'Gnome' && lineage === 'Forest Gnome') add(lineage, 'Minor Illusion', 'Speak with Animals');
    if (species === 'Gnome' && lineage === 'Rock Gnome') add(lineage, 'Mending', 'Prestidigitation');
    if (species === 'Tiefling') {
      add(species, 'Thaumaturgy');
      if (Object.hasOwn(fiendish, legacy)) add('Fiendish Legacy', ...fiendish[legacy].slice(0, count));
    }
    return out;
  }

  const grants = {
    Paladin: { 2: ['Divine Smite'], 5: ['Find Steed'] },
    'Oath of Devotion': {
      3: ['Protection from Evil and Good', 'Shield of Faith'], 5: ['Aid', 'Zone of Truth'],
      9: ['Beacon of Hope', 'Dispel Magic'], 13: ['Freedom of Movement', 'Guardian of Faith'], 17: ['Commune', 'Flame Strike']
    },
    'Oath of Vengeance': {
      3: ['Bane', "Hunter's Mark"], 5: ['Hold Person', 'Misty Step'], 9: ['Haste', 'Protection from Energy'],
      13: ['Banishment', 'Dimension Door'], 17: ['Hold Monster', 'Scrying']
    },
    'College of Glamour': { 3: ['Charm Person', 'Mirror Image'], 6: ['Command'] },
    Bard: { 20: ['Power Word Heal', 'Power Word Kill'] },
    Warlock: { 9: ['Contact Other Plane'] },
    'Fiend Patron': {
      3: ['Burning Hands', 'Command', 'Scorching Ray', 'Suggestion'], 5: ['Fireball', 'Stinking Cloud'],
      7: ['Fire Shield', 'Wall of Fire'], 9: ['Geas', 'Insect Plague']
    }
  };
  const features = {
    Bard: [
      [5, 'Font of Inspiration', 'Recover inspiration on short rests or by trading spell slots.'],
      [7, 'Countercharm', 'Help someone shake off fear or a charm.'],
      [9, 'Expertise', 'Choose two more proficient skills to specialize in.'],
      [10, 'Magical Secrets', 'New preparations can also draw from Cleric, Druid and Wizard spells.'],
      [18, 'Superior Inspiration', 'Regain inspiration when combat begins and reserves are low.'],
      [20, 'Words of Creation', 'Your power words of healing and death can reach another target.']
    ],
    'College of Glamour': [
      [6, 'Mantle of Majesty', 'Assume a regal presence and issue magical commands.'],
      [14, 'Unbreakable Majesty', 'Use your otherworldly presence to foil attacks.']
    ],
    Monk: [
      [5, 'Extra Attack', 'Strike twice with the Attack action.'],
      [5, 'Stunning Strike', 'Spend focus to stun or slow a foe on a hit.'],
      [6, 'Empowered Strikes', 'Your unarmed blows can deal Force damage.'],
      [7, 'Evasion', 'Take less damage from effects that allow a Dexterity save.'],
      [9, 'Acrobatic Movement', 'Run over water and up walls.'],
      [10, 'Heightened Focus', 'Improve your flurry, defense and movement techniques.'],
      [10, 'Self-Restoration', 'End fear, poison or a charm on yourself.'],
      [13, 'Deflect Energy', 'Deflect attacks regardless of damage type.'],
      [14, 'Disciplined Survivor', 'Gain proficiency in every save and spend focus to retry failures.'],
      [15, 'Perfect Focus', 'Restore low focus reserves as combat starts.'],
      [18, 'Superior Defense', 'Spend focus to resist most damage.'],
      [20, 'Body and Mind', 'Increase Dexterity and Wisdom by four each, up to 25.']
    ],
    'Warrior of Mercy': [
      [6, "Physician's Touch", 'Use your touch to relieve afflictions or poison a foe.'],
      [11, 'Flurry of Healing and Harm', 'Weave healing or harm into a flurry.'],
      [17, 'Hand of Ultimate Mercy', 'Spend focus to bring someone back to life.']
    ],
    Paladin: [
      [5, 'Extra Attack', 'Strike twice with the Attack action.'],
      [5, 'Faithful Steed', 'Summon a magical mount with Find Steed.'],
      [6, 'Aura of Protection', 'Bolster your saves and those of nearby allies.'],
      [9, 'Abjure Foes', 'Channel divine power to terrify enemies.'],
      [10, 'Aura of Courage', 'Your aura shields allies from fear.'],
      [11, 'Radiant Strikes', 'Add 1d8 Radiant damage to melee weapon and unarmed hits.'],
      [14, 'Restoring Touch', 'Spend Lay On Hands points to clear conditions.'],
      [18, 'Aura Expansion', 'Your aura reaches 30 feet.']
    ],
    'Oath of Devotion': [
      [7, 'Aura of Devotion', 'Your aura protects against charms.'],
      [15, 'Smite of Protection', 'Divine Smite briefly grants cover inside your aura.'],
      [20, 'Holy Nimbus', 'Surround yourself with sunlight that burns enemies and wards against evil.']
    ],
    'Oath of Vengeance': [
      [7, 'Relentless Avenger', 'Halt a foe and reposition after an opportunity hit.'],
      [15, 'Soul of Vengeance', 'Retaliate when your sworn enemy attacks.'],
      [20, 'Avenging Angel', 'Take flight and frighten nearby enemies.']
    ],
    Wizard: [
      [5, 'Memorize Spell', 'Exchange one preparation during a short rest.'],
      [18, 'Spell Mastery', 'Master a first and a second level spell for repeated casting.'],
      [20, 'Signature Spells', 'Keep two third level favorites ready with free casts.']
    ],
    Evoker: [
      [6, 'Sculpt Spells', 'Shield allies from the effects of your evocations.'],
      [10, 'Empowered Evocation', 'Add Intelligence to an evocation damage roll.'],
      [14, 'Overchannel', 'Maximize spell damage at a growing risk to yourself.']
    ],
    Warlock: [
      [9, 'Contact Patron', 'Consult your patron through Contact Other Plane.'],
      ...[6,7,8,9].map(n => [2*n-1, 'Mystic Arcanum (' + n + ')', 'Choose a level ' + n + ' spell to cast once per long rest.']),
      [20, 'Eldritch Master', 'Magical Cunning restores every Pact Magic slot.']
    ],
    'Fiend Patron': [
      [6, "Dark One's Own Luck", 'Boost an ability check or a save with infernal luck.'],
      [10, 'Fiendish Resilience', 'Choose a damage resistance after resting.'],
      [14, 'Hurl Through Hell', 'Banish a foe briefly to the Lower Planes on a hit.']
    ]
  };

  function stats(cls, level) {
    const i = level - 1;
    const pact = cls === 'Warlock', wizard = cls === 'Wizard';
    const slots = pact || cls === 'Monk' ? [] : full[cls === 'Paladin' ? Math.floor(i / 2) : i];
    const pactLevel = pact ? Math.min(5, Math.ceil(level / 2)) : 0;
    const resources = {};
    if (pact) resources.invocations = invocations[i];
    if (cls === 'Monk') {
      resources.focus = level === 1 ? 0 : level;
      resources.martialArts = level >= 17 ? '1d12' : level >= 11 ? '1d10' : level >= 5 ? '1d8' : '1d6';
    }
    if (cls === 'Bard') resources.inspiration = level >= 15 ? 'd12' : level >= 10 ? 'd10' : level >= 5 ? 'd8' : 'd6';
    if (cls === 'Paladin') Object.assign(resources, { masteries: 2, layOnHands: 5*level, channelDivinity: level < 3 ? 0 : level < 11 ? 2 : 3 });
    return {
      pb: 2 + Math.floor(i / 4), slots, pactLevel, pactSlots: pact ? (level >= 17 ? 4 : level >= 11 ? 3 : level >= 2 ? 2 : 1) : 0,
      cantrips: wizard || pact || cls === 'Bard' ? 2 + Number(wizard) + Number(level >= 4) + Number(level >= 10) : 0,
      prepared: prepared[cls]?.[i] || 0, spellbook: wizard ? 6 + 2*i : 0, resources
    };
  }

  // Name, level, school, classes and optional concentration/ritual flags. No spell descriptions.
  const spells = [
    ["Acid Splash", 0, "Evocation", ["Wi"]],
    ["Chill Touch", 0, "Necromancy", ["Wa", "Wi"]],
    ["Dancing Lights", 0, "Illusion", ["Ba", "Wi"], "C"],
    ["Druidcraft", 0, "Transmutation", ["Dr"]],
    ["Eldritch Blast", 0, "Evocation", ["Wa"]],
    ["Elementalism", 0, "Transmutation", ["Dr", "Wi"]],
    ["Fire Bolt", 0, "Evocation", ["Wi"]],
    ["Guidance", 0, "Divination", ["Cl", "Dr"], "C"],
    ["Light", 0, "Evocation", ["Ba", "Cl", "Wi"]],
    ["Mage Hand", 0, "Conjuration", ["Ba", "Wa", "Wi"]],
    ["Mending", 0, "Transmutation", ["Ba", "Cl", "Dr", "Wi"]],
    ["Message", 0, "Transmutation", ["Ba", "Dr", "Wi"]],
    ["Minor Illusion", 0, "Illusion", ["Ba", "Wa", "Wi"]],
    ["Poison Spray", 0, "Necromancy", ["Dr", "Wa", "Wi"]],
    ["Prestidigitation", 0, "Transmutation", ["Ba", "Wa", "Wi"]],
    ["Produce Flame", 0, "Conjuration", ["Dr"]],
    ["Ray of Frost", 0, "Evocation", ["Wi"]],
    ["Resistance", 0, "Abjuration", ["Cl", "Dr"], "C"],
    ["Sacred Flame", 0, "Evocation", ["Cl"]],
    ["Shillelagh", 0, "Transmutation", ["Dr"]],
    ["Shocking Grasp", 0, "Evocation", ["Wi"]],
    ["Spare the Dying", 0, "Necromancy", ["Cl", "Dr"]],
    ["Starry Wisp", 0, "Evocation", ["Ba", "Dr"]],
    ["Thaumaturgy", 0, "Transmutation", ["Cl"]],
    ["True Strike", 0, "Divination", ["Ba", "Wa", "Wi"]],
    ["Vicious Mockery", 0, "Enchantment", ["Ba"]],
    ["Alarm", 1, "Abjuration", ["Wi"], "R"],
    ["Animal Friendship", 1, "Enchantment", ["Ba", "Dr"]],
    ["Bane", 1, "Enchantment", ["Ba", "Cl", "Wa"], "C"],
    ["Bless", 1, "Enchantment", ["Cl", "Pa"], "C"],
    ["Burning Hands", 1, "Evocation", ["Wi"]],
    ["Charm Person", 1, "Enchantment", ["Ba", "Dr", "Wa", "Wi"]],
    ["Chromatic Orb", 1, "Evocation", ["Wi"]],
    ["Color Spray", 1, "Illusion", ["Ba", "Wi"]],
    ["Command", 1, "Enchantment", ["Ba", "Cl", "Pa"]],
    ["Comprehend Languages", 1, "Divination", ["Ba", "Wa", "Wi"], "R"],
    ["Create or Destroy Water", 1, "Transmutation", ["Cl", "Dr"]],
    ["Cure Wounds", 1, "Abjuration", ["Ba", "Cl", "Dr", "Pa"]],
    ["Detect Evil and Good", 1, "Divination", ["Cl", "Pa"], "C"],
    ["Detect Magic", 1, "Divination", ["Ba", "Cl", "Dr", "Pa", "Wa", "Wi"], "CR"],
    ["Detect Poison and Disease", 1, "Divination", ["Cl", "Dr", "Pa"], "CR"],
    ["Disguise Self", 1, "Illusion", ["Ba", "Wi"]],
    ["Dissonant Whispers", 1, "Enchantment", ["Ba"]],
    ["Divine Favor", 1, "Transmutation", ["Pa"]],
    ["Divine Smite", 1, "Evocation", ["Pa"]],
    ["Entangle", 1, "Conjuration", ["Dr"], "C"],
    ["Expeditious Retreat", 1, "Transmutation", ["Wa", "Wi"], "C"],
    ["Faerie Fire", 1, "Evocation", ["Ba", "Dr"], "C"],
    ["False Life", 1, "Necromancy", ["Wi"]],
    ["Feather Fall", 1, "Transmutation", ["Ba", "Wi"]],
    ["Find Familiar", 1, "Conjuration", ["Wi"], "R"],
    ["Floating Disk", 1, "Conjuration", ["Wi"], "R"],
    ["Fog Cloud", 1, "Conjuration", ["Dr", "Wi"], "C"],
    ["Goodberry", 1, "Conjuration", ["Dr"]],
    ["Grease", 1, "Conjuration", ["Wi"]],
    ["Guiding Bolt", 1, "Evocation", ["Cl"]],
    ["Healing Word", 1, "Abjuration", ["Ba", "Cl", "Dr"]],
    ["Hellish Rebuke", 1, "Evocation", ["Wa"]],
    ["Heroism", 1, "Enchantment", ["Ba", "Pa"], "C"],
    ["Hex", 1, "Enchantment", ["Wa"], "C"],
    ["Hideous Laughter", 1, "Enchantment", ["Ba", "Wa", "Wi"], "C"],
    ["Ice Knife", 1, "Conjuration", ["Dr", "Wi"]],
    ["Identify", 1, "Divination", ["Ba", "Wi"], "R"],
    ["Illusory Script", 1, "Illusion", ["Ba", "Wa", "Wi"], "R"],
    ["Inflict Wounds", 1, "Necromancy", ["Cl"]],
    ["Jump", 1, "Transmutation", ["Dr", "Wi"]],
    ["Longstrider", 1, "Transmutation", ["Ba", "Dr", "Wi"]],
    ["Mage Armor", 1, "Abjuration", ["Wi"]],
    ["Magic Missile", 1, "Evocation", ["Wi"]],
    ["Protection from Evil and Good", 1, "Abjuration", ["Cl", "Dr", "Pa", "Wa", "Wi"], "C"],
    ["Purify Food and Drink", 1, "Transmutation", ["Cl", "Dr", "Pa"], "R"],
    ["Ray of Sickness", 1, "Necromancy", ["Wi"]],
    ["Sanctuary", 1, "Abjuration", ["Cl"]],
    ["Searing Smite", 1, "Evocation", ["Pa"]],
    ["Shield", 1, "Abjuration", ["Wi"]],
    ["Shield of Faith", 1, "Abjuration", ["Cl", "Pa"], "C"],
    ["Silent Image", 1, "Illusion", ["Ba", "Wi"], "C"],
    ["Sleep", 1, "Enchantment", ["Ba", "Wi"], "C"],
    ["Speak with Animals", 1, "Divination", ["Ba", "Dr", "Wa"], "R"],
    ["Thunderwave", 1, "Evocation", ["Ba", "Dr", "Wi"]],
    ["Unseen Servant", 1, "Conjuration", ["Ba", "Wa", "Wi"], "R"],
    ["Acid Arrow", 2, "Evocation", ["Wi"]],
    ["Aid", 2, "Abjuration", ["Ba", "Cl", "Dr", "Pa"]],
    ["Alter Self", 2, "Transmutation", ["Wi"], "C"],
    ["Animal Messenger", 2, "Enchantment", ["Ba", "Dr"], "R"],
    ["Arcane Lock", 2, "Abjuration", ["Wi"]],
    ["Arcanist's Magic Aura", 2, "Illusion", ["Wi"]],
    ["Augury", 2, "Divination", ["Cl", "Dr", "Wi"], "R"],
    ["Barkskin", 2, "Transmutation", ["Dr"]],
    ["Blindness/Deafness", 2, "Transmutation", ["Ba", "Cl", "Wi"]],
    ["Blur", 2, "Illusion", ["Wi"], "C"],
    ["Calm Emotions", 2, "Enchantment", ["Ba", "Cl"], "C"],
    ["Continual Flame", 2, "Evocation", ["Cl", "Dr", "Wi"]],
    ["Darkness", 2, "Evocation", ["Wa", "Wi"], "C"],
    ["Darkvision", 2, "Transmutation", ["Dr", "Wi"]],
    ["Detect Thoughts", 2, "Divination", ["Ba", "Wi"], "C"],
    ["Dragon's Breath", 2, "Transmutation", ["Wi"], "C"],
    ["Enhance Ability", 2, "Transmutation", ["Ba", "Cl", "Dr", "Wi"], "C"],
    ["Enlarge/Reduce", 2, "Transmutation", ["Ba", "Dr", "Wi"], "C"],
    ["Enthrall", 2, "Enchantment", ["Ba", "Wa"], "C"],
    ["Find Steed", 2, "Conjuration", ["Pa"]],
    ["Find Traps", 2, "Divination", ["Cl", "Dr"]],
    ["Flame Blade", 2, "Evocation", ["Dr"], "C"],
    ["Flaming Sphere", 2, "Evocation", ["Dr", "Wi"], "C"],
    ["Gentle Repose", 2, "Necromancy", ["Cl", "Pa", "Wi"], "R"],
    ["Gust of Wind", 2, "Evocation", ["Dr", "Wi"], "C"],
    ["Heat Metal", 2, "Transmutation", ["Ba", "Dr"], "C"],
    ["Hold Person", 2, "Enchantment", ["Ba", "Cl", "Dr", "Wa", "Wi"], "C"],
    ["Invisibility", 2, "Illusion", ["Ba", "Wa", "Wi"], "C"],
    ["Knock", 2, "Transmutation", ["Ba", "Wi"]],
    ["Lesser Restoration", 2, "Abjuration", ["Ba", "Cl", "Dr", "Pa"]],
    ["Levitate", 2, "Transmutation", ["Wi"], "C"],
    ["Locate Animals or Plants", 2, "Divination", ["Ba", "Dr"], "R"],
    ["Locate Object", 2, "Divination", ["Ba", "Cl", "Dr", "Pa", "Wi"], "C"],
    ["Magic Mouth", 2, "Illusion", ["Ba", "Wi"], "R"],
    ["Magic Weapon", 2, "Transmutation", ["Pa", "Wi"]],
    ["Mind Spike", 2, "Divination", ["Wa", "Wi"], "C"],
    ["Mirror Image", 2, "Illusion", ["Ba", "Wa", "Wi"]],
    ["Misty Step", 2, "Conjuration", ["Wa", "Wi"]],
    ["Moonbeam", 2, "Evocation", ["Dr"], "C"],
    ["Pass without Trace", 2, "Abjuration", ["Dr"], "C"],
    ["Prayer of Healing", 2, "Abjuration", ["Cl", "Pa"]],
    ["Protection from Poison", 2, "Abjuration", ["Cl", "Dr", "Pa"]],
    ["Ray of Enfeeblement", 2, "Necromancy", ["Wa", "Wi"], "C"],
    ["Rope Trick", 2, "Transmutation", ["Wi"]],
    ["Scorching Ray", 2, "Evocation", ["Wi"]],
    ["See Invisibility", 2, "Divination", ["Ba", "Wi"]],
    ["Shatter", 2, "Evocation", ["Ba", "Wi"]],
    ["Shining Smite", 2, "Transmutation", ["Pa"], "C"],
    ["Silence", 2, "Illusion", ["Ba", "Cl"], "CR"],
    ["Spider Climb", 2, "Transmutation", ["Wa", "Wi"], "C"],
    ["Spike Growth", 2, "Transmutation", ["Dr"], "C"],
    ["Spiritual Weapon", 2, "Evocation", ["Cl"], "C"],
    ["Suggestion", 2, "Enchantment", ["Ba", "Wa", "Wi"], "C"],
    ["Warding Bond", 2, "Abjuration", ["Cl", "Pa"]],
    ["Web", 2, "Conjuration", ["Wi"], "C"],
    ["Zone of Truth", 2, "Enchantment", ["Ba", "Cl", "Pa"]],
    ["Animate Dead", 3, "Necromancy", ["Cl", "Wi"]],
    ["Beacon of Hope", 3, "Abjuration", ["Cl"], "C"],
    ["Bestow Curse", 3, "Necromancy", ["Ba", "Cl", "Wi"], "C"],
    ["Blink", 3, "Transmutation", ["Wi"]],
    ["Call Lightning", 3, "Conjuration", ["Dr"], "C"],
    ["Clairvoyance", 3, "Divination", ["Ba", "Cl", "Wi"], "C"],
    ["Conjure Animals", 3, "Conjuration", ["Dr"], "C"],
    ["Counterspell", 3, "Abjuration", ["Wa", "Wi"]],
    ["Create Food and Water", 3, "Conjuration", ["Cl", "Pa"]],
    ["Daylight", 3, "Evocation", ["Cl", "Dr", "Pa"]],
    ["Dispel Magic", 3, "Abjuration", ["Ba", "Cl", "Dr", "Pa", "Wa", "Wi"]],
    ["Fear", 3, "Illusion", ["Ba", "Wa", "Wi"], "C"],
    ["Fireball", 3, "Evocation", ["Wi"]],
    ["Fly", 3, "Transmutation", ["Wa", "Wi"], "C"],
    ["Gaseous Form", 3, "Transmutation", ["Wa", "Wi"], "C"],
    ["Glyph of Warding", 3, "Abjuration", ["Ba", "Cl", "Wi"]],
    ["Haste", 3, "Transmutation", ["Wi"], "C"],
    ["Hypnotic Pattern", 3, "Illusion", ["Ba", "Wa", "Wi"], "C"],
    ["Lightning Bolt", 3, "Evocation", ["Wi"]],
    ["Magic Circle", 3, "Abjuration", ["Cl", "Pa", "Wa", "Wi"]],
    ["Major Image", 3, "Illusion", ["Ba", "Wa", "Wi"], "C"],
    ["Mass Healing Word", 3, "Abjuration", ["Ba", "Cl"]],
    ["Meld into Stone", 3, "Transmutation", ["Cl", "Dr"], "R"],
    ["Nondetection", 3, "Abjuration", ["Ba", "Wi"]],
    ["Phantom Steed", 3, "Illusion", ["Wi"], "R"],
    ["Plant Growth", 3, "Transmutation", ["Ba", "Dr"]],
    ["Protection from Energy", 3, "Abjuration", ["Cl", "Dr", "Wi"], "C"],
    ["Remove Curse", 3, "Abjuration", ["Cl", "Pa", "Wa", "Wi"]],
    ["Revivify", 3, "Necromancy", ["Cl", "Dr", "Pa"]],
    ["Sending", 3, "Divination", ["Ba", "Cl", "Wi"]],
    ["Sleet Storm", 3, "Conjuration", ["Dr", "Wi"], "C"],
    ["Slow", 3, "Transmutation", ["Ba", "Wi"], "C"],
    ["Speak with Dead", 3, "Necromancy", ["Ba", "Cl", "Wi"]],
    ["Speak with Plants", 3, "Transmutation", ["Ba", "Dr"]],
    ["Spirit Guardians", 3, "Conjuration", ["Cl"], "C"],
    ["Stinking Cloud", 3, "Conjuration", ["Ba", "Wi"], "C"],
    ["Tiny Hut", 3, "Evocation", ["Ba", "Wi"], "R"],
    ["Tongues", 3, "Divination", ["Ba", "Cl", "Wa", "Wi"]],
    ["Vampiric Touch", 3, "Necromancy", ["Wa", "Wi"], "C"],
    ["Water Breathing", 3, "Transmutation", ["Dr", "Wi"], "R"],
    ["Water Walk", 3, "Transmutation", ["Cl", "Dr"], "R"],
    ["Wind Wall", 3, "Evocation", ["Dr"], "C"],
    ["Arcane Eye", 4, "Divination", ["Wi"], "C"],
    ["Aura of Life", 4, "Abjuration", ["Cl", "Pa"], "C"],
    ["Banishment", 4, "Abjuration", ["Cl", "Pa", "Wa", "Wi"], "C"],
    ["Black Tentacles", 4, "Conjuration", ["Wi"], "C"],
    ["Blight", 4, "Necromancy", ["Dr", "Wa", "Wi"]],
    ["Charm Monster", 4, "Enchantment", ["Ba", "Dr", "Wa", "Wi"]],
    ["Compulsion", 4, "Enchantment", ["Ba"], "C"],
    ["Confusion", 4, "Enchantment", ["Ba", "Dr", "Wi"], "C"],
    ["Conjure Minor Elementals", 4, "Conjuration", ["Dr", "Wi"], "C"],
    ["Conjure Woodland Beings", 4, "Conjuration", ["Dr"], "C"],
    ["Control Water", 4, "Transmutation", ["Cl", "Dr", "Wi"], "C"],
    ["Death Ward", 4, "Abjuration", ["Cl", "Pa"]],
    ["Dimension Door", 4, "Conjuration", ["Ba", "Wa", "Wi"]],
    ["Divination", 4, "Divination", ["Cl", "Dr", "Wi"], "R"],
    ["Dominate Beast", 4, "Enchantment", ["Dr"], "C"],
    ["Fabricate", 4, "Transmutation", ["Wi"]],
    ["Faithful Hound", 4, "Conjuration", ["Wi"]],
    ["Fire Shield", 4, "Evocation", ["Dr", "Wi"]],
    ["Freedom of Movement", 4, "Abjuration", ["Ba", "Cl", "Dr"]],
    ["Giant Insect", 4, "Conjuration", ["Dr"], "C"],
    ["Greater Invisibility", 4, "Illusion", ["Ba", "Wi"], "C"],
    ["Guardian of Faith", 4, "Conjuration", ["Cl"]],
    ["Hallucinatory Terrain", 4, "Illusion", ["Ba", "Dr", "Wa", "Wi"]],
    ["Ice Storm", 4, "Evocation", ["Dr", "Wi"]],
    ["Locate Creature", 4, "Divination", ["Ba", "Cl", "Dr", "Pa", "Wi"], "C"],
    ["Phantasmal Killer", 4, "Illusion", ["Ba", "Wi"], "C"],
    ["Polymorph", 4, "Transmutation", ["Ba", "Dr", "Wi"], "C"],
    ["Private Sanctum", 4, "Abjuration", ["Wi"]],
    ["Resilient Sphere", 4, "Abjuration", ["Wi"], "C"],
    ["Secret Chest", 4, "Conjuration", ["Wi"]],
    ["Stone Shape", 4, "Transmutation", ["Cl", "Dr", "Wi"]],
    ["Stoneskin", 4, "Transmutation", ["Dr", "Wi"], "C"],
    ["Vitriolic Sphere", 4, "Evocation", ["Wi"]],
    ["Wall of Fire", 4, "Evocation", ["Dr", "Wi"], "C"],
    ["Animate Objects", 5, "Transmutation", ["Ba", "Wi"], "C"],
    ["Antilife Shell", 5, "Abjuration", ["Dr"], "C"],
    ["Arcane Hand", 5, "Evocation", ["Wi"], "C"],
    ["Awaken", 5, "Transmutation", ["Ba", "Dr"]],
    ["Cloudkill", 5, "Conjuration", ["Wi"], "C"],
    ["Commune", 5, "Divination", ["Cl"], "R"],
    ["Commune with Nature", 5, "Divination", ["Dr"], "R"],
    ["Cone of Cold", 5, "Evocation", ["Dr", "Wi"]],
    ["Conjure Elemental", 5, "Conjuration", ["Dr", "Wi"], "C"],
    ["Contact Other Plane", 5, "Divination", ["Wa", "Wi"], "R"],
    ["Contagion", 5, "Necromancy", ["Cl", "Dr"]],
    ["Creation", 5, "Illusion", ["Wi"]],
    ["Dispel Evil and Good", 5, "Abjuration", ["Cl", "Pa"], "C"],
    ["Dominate Person", 5, "Enchantment", ["Ba", "Wi"], "C"],
    ["Dream", 5, "Illusion", ["Ba", "Wa", "Wi"]],
    ["Flame Strike", 5, "Evocation", ["Cl"]],
    ["Geas", 5, "Enchantment", ["Ba", "Cl", "Dr", "Pa", "Wi"]],
    ["Greater Restoration", 5, "Abjuration", ["Ba", "Cl", "Dr", "Pa"]],
    ["Hallow", 5, "Abjuration", ["Cl"]],
    ["Hold Monster", 5, "Enchantment", ["Ba", "Wa", "Wi"], "C"],
    ["Insect Plague", 5, "Conjuration", ["Cl", "Dr"], "C"],
    ["Legend Lore", 5, "Divination", ["Ba", "Cl", "Wi"]],
    ["Mass Cure Wounds", 5, "Abjuration", ["Ba", "Cl", "Dr"]],
    ["Mislead", 5, "Illusion", ["Ba", "Wa", "Wi"], "C"],
    ["Modify Memory", 5, "Enchantment", ["Ba", "Wi"], "C"],
    ["Passwall", 5, "Transmutation", ["Wi"]],
    ["Planar Binding", 5, "Abjuration", ["Ba", "Cl", "Dr", "Wa", "Wi"]],
    ["Raise Dead", 5, "Necromancy", ["Ba", "Cl", "Pa"]],
    ["Reincarnate", 5, "Necromancy", ["Dr"]],
    ["Scrying", 5, "Divination", ["Ba", "Cl", "Dr", "Wa", "Wi"], "C"],
    ["Seeming", 5, "Illusion", ["Ba", "Wi"]],
    ["Summon Dragon", 5, "Conjuration", ["Wi"], "C"],
    ["Telekinesis", 5, "Transmutation", ["Wi"], "C"],
    ["Telepathic Bond", 5, "Divination", ["Ba", "Wi"], "R"],
    ["Teleportation Circle", 5, "Conjuration", ["Ba", "Wa", "Wi"]],
    ["Tree Stride", 5, "Conjuration", ["Dr"], "C"],
    ["Wall of Force", 5, "Evocation", ["Wi"], "C"],
    ["Wall of Stone", 5, "Evocation", ["Dr", "Wi"], "C"],
    ["Blade Barrier", 6, "Evocation", ["Cl"], "C"],
    ["Chain Lightning", 6, "Evocation", ["Wi"]],
    ["Circle of Death", 6, "Necromancy", ["Wa", "Wi"]],
    ["Conjure Fey", 6, "Conjuration", ["Dr"], "C"],
    ["Contingency", 6, "Abjuration", ["Wi"]],
    ["Create Undead", 6, "Necromancy", ["Cl", "Wa", "Wi"]],
    ["Disintegrate", 6, "Transmutation", ["Wi"]],
    ["Eyebite", 6, "Necromancy", ["Ba", "Wa", "Wi"], "C"],
    ["Find the Path", 6, "Divination", ["Ba", "Cl", "Dr"], "C"],
    ["Flesh to Stone", 6, "Transmutation", ["Dr", "Wi"], "C"],
    ["Forbiddance", 6, "Abjuration", ["Cl"], "R"],
    ["Freezing Sphere", 6, "Evocation", ["Wi"]],
    ["Globe of Invulnerability", 6, "Abjuration", ["Wi"], "C"],
    ["Guards and Wards", 6, "Abjuration", ["Ba", "Wi"]],
    ["Harm", 6, "Necromancy", ["Cl"]],
    ["Heal", 6, "Abjuration", ["Cl", "Dr"]],
    ["Heroes' Feast", 6, "Conjuration", ["Ba", "Cl", "Dr"]],
    ["Instant Summons", 6, "Conjuration", ["Wi"], "R"],
    ["Irresistible Dance", 6, "Enchantment", ["Ba", "Wi"], "C"],
    ["Magic Jar", 6, "Necromancy", ["Wi"]],
    ["Mass Suggestion", 6, "Enchantment", ["Ba", "Wi"]],
    ["Move Earth", 6, "Transmutation", ["Dr", "Wi"], "C"],
    ["Planar Ally", 6, "Conjuration", ["Cl"]],
    ["Programmed Illusion", 6, "Illusion", ["Ba", "Wi"]],
    ["Sunbeam", 6, "Evocation", ["Cl", "Dr", "Wi"], "C"],
    ["Transport via Plants", 6, "Conjuration", ["Dr"]],
    ["True Seeing", 6, "Divination", ["Ba", "Cl", "Wa", "Wi"]],
    ["Wall of Ice", 6, "Evocation", ["Wi"], "C"],
    ["Wall of Thorns", 6, "Conjuration", ["Dr"], "C"],
    ["Wind Walk", 6, "Transmutation", ["Dr"]],
    ["Word of Recall", 6, "Conjuration", ["Cl"]],
    ["Arcane Sword", 7, "Evocation", ["Ba", "Wi"], "C"],
    ["Conjure Celestial", 7, "Conjuration", ["Cl"], "C"],
    ["Delayed Blast Fireball", 7, "Evocation", ["Wi"], "C"],
    ["Divine Word", 7, "Evocation", ["Cl"]],
    ["Etherealness", 7, "Conjuration", ["Ba", "Cl", "Wa", "Wi"]],
    ["Finger of Death", 7, "Necromancy", ["Wa", "Wi"]],
    ["Fire Storm", 7, "Evocation", ["Cl", "Dr"]],
    ["Forcecage", 7, "Evocation", ["Ba", "Wa", "Wi"], "C"],
    ["Magnificent Mansion", 7, "Conjuration", ["Ba", "Wi"]],
    ["Mirage Arcane", 7, "Illusion", ["Ba", "Dr", "Wi"]],
    ["Plane Shift", 7, "Conjuration", ["Cl", "Dr", "Wa", "Wi"]],
    ["Prismatic Spray", 7, "Evocation", ["Ba", "Wi"]],
    ["Project Image", 7, "Illusion", ["Ba", "Wi"], "C"],
    ["Regenerate", 7, "Transmutation", ["Ba", "Cl", "Dr"]],
    ["Resurrection", 7, "Necromancy", ["Ba", "Cl"]],
    ["Reverse Gravity", 7, "Transmutation", ["Dr", "Wi"], "C"],
    ["Sequester", 7, "Transmutation", ["Wi"]],
    ["Simulacrum", 7, "Illusion", ["Wi"]],
    ["Symbol", 7, "Abjuration", ["Ba", "Cl", "Dr", "Wi"]],
    ["Teleport", 7, "Conjuration", ["Ba", "Wi"]],
    ["Animal Shapes", 8, "Transmutation", ["Dr"]],
    ["Antimagic Field", 8, "Abjuration", ["Cl", "Wi"], "C"],
    ["Antipathy/Sympathy", 8, "Enchantment", ["Ba", "Dr", "Wi"]],
    ["Befuddlement", 8, "Enchantment", ["Ba", "Dr", "Wa", "Wi"]],
    ["Clone", 8, "Necromancy", ["Wi"]],
    ["Control Weather", 8, "Transmutation", ["Cl", "Dr", "Wi"], "C"],
    ["Demiplane", 8, "Conjuration", ["Wa", "Wi"]],
    ["Dominate Monster", 8, "Enchantment", ["Ba", "Wa", "Wi"], "C"],
    ["Earthquake", 8, "Transmutation", ["Cl", "Dr"], "C"],
    ["Glibness", 8, "Enchantment", ["Ba", "Wa"]],
    ["Holy Aura", 8, "Abjuration", ["Cl"], "C"],
    ["Incendiary Cloud", 8, "Conjuration", ["Dr", "Wi"], "C"],
    ["Maze", 8, "Conjuration", ["Wi"], "C"],
    ["Mind Blank", 8, "Abjuration", ["Ba", "Wi"]],
    ["Power Word Stun", 8, "Enchantment", ["Ba", "Wa", "Wi"]],
    ["Sunburst", 8, "Evocation", ["Cl", "Dr", "Wi"]],
    ["Tsunami", 8, "Conjuration", ["Dr"], "C"],
    ["Astral Projection", 9, "Necromancy", ["Cl", "Wa", "Wi"]],
    ["Foresight", 9, "Divination", ["Ba", "Dr", "Wa", "Wi"]],
    ["Gate", 9, "Conjuration", ["Cl", "Wa", "Wi"], "C"],
    ["Imprisonment", 9, "Abjuration", ["Wa", "Wi"]],
    ["Mass Heal", 9, "Abjuration", ["Cl"]],
    ["Meteor Swarm", 9, "Evocation", ["Wi"]],
    ["Power Word Heal", 9, "Enchantment", ["Ba", "Cl"]],
    ["Power Word Kill", 9, "Enchantment", ["Ba", "Wa", "Wi"]],
    ["Prismatic Wall", 9, "Abjuration", ["Ba", "Wi"]],
    ["Shapechange", 9, "Transmutation", ["Dr", "Wi"], "C"],
    ["Storm of Vengeance", 9, "Conjuration", ["Dr"], "C"],
    ["Time Stop", 9, "Transmutation", ["Wi"]],
    ["True Polymorph", 9, "Transmutation", ["Ba", "Wa", "Wi"], "C"],
    ["True Resurrection", 9, "Necromancy", ["Cl", "Dr"]],
    ["Weird", 9, "Illusion", ["Wa", "Wi"], "C"],
    ["Wish", 9, "Conjuration", ["Wi"]],
  ].map(([n,l,s,cl,tags = '']) => ({ n, l, s, cl, c: tags.includes('C'), r: tags.includes('R') }));

  function install(D) {
    D.MAX_LEVEL = 20;
    D.SPELL_DATA_MAX = 9;
    const levels = Array.from({ length: 20 }, (_, i) => i + 1);
    for (const level of levels) {
      D.PB_TABLE[level-1] = stats('Bard', level).pb;
      for (const [type, cls] of [['full','Wizard'], ['half','Paladin']]) {
        D.SLOT_TABLES[type][level] = Object.fromEntries(stats(cls, level).slots.map((n,i) => [i+1,n]));
      }
      const pact = stats('Warlock', level);
      D.PACT_TABLE[level] = { slots: pact.pactSlots, level: pact.pactLevel };
    }
    for (const [cls, subclasses] of Object.entries(paths)) {
      const c = D.CLASSES[cls];
      if (c.caster) {
        for (const key of Object.keys(c.caster.prog)) c.caster.prog[key] = levels.map(l => stats(cls,l)[key]);
      }
      for (const name of [cls, ...subclasses]) {
        const entry = name === cls ? c : c.subclasses[name];
        entry.features = entry.features.filter(f => f[0] < 5).concat(features[name]);
        if (grants[name]) {
          entry.alwaysPrepared = [];
          entry.alwaysPreparedAt = grants[name];
        }
      }
    }
    D.CLASSES.Bard.expertiseAt.push({ level: 9, count: 2 });
    D.CLASSES.Monk.martialArts.dice = levels.map(l => stats('Monk', l).resources.martialArts);
    const inv = D.CLASSES.Warlock.invocations;
    inv.countByLevel = invocations;
    for (const [name,[minLevel,text,requires]] of Object.entries(laterInvocations)) inv.options[name] = { minLevel, text, requires };
    const known = new Map(D.SPELLS.map(s => [s.n, s]));
    for (const spell of spells) {
      const entry = known.get(spell.n);
      if (entry) {
        entry.s = spell.s;
        entry.c ??= spell.c;
        entry.r ??= spell.r;
      } else D.SPELLS.push(spell);
    }
    D.progression = { supports, stats, speciesGrants };
  }
  return { install, supports, stats, features, grants, speciesGrants, spells, laterInvocations };
})();
