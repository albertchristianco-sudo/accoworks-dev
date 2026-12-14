// Things Ac builds. The home row follows the order of featured entries.
// Only link destinations that are public and verified; private work stays unlinked.

export type Project = {
  name: string;
  summary: string;
  status: string;
  palette: 'play' | 'money' | 'site' | 'business' | 'training';
  featured?: boolean;
  link?: { href: string; label: string };
};

export const projects: Project[] = [
  {
    name: 'Character Forge',
    summary: 'A free D&D 2024 character builder for levels 1 to 6. It handles the math and prints your sheet to PDF.',
    status: 'Live, public',
    palette: 'play',
    featured: true,
    link: { href: 'https://forge.accoworks.dev/', label: 'Open Character Forge' },
  },
  {
    name: 'Yamira',
    summary: 'A money app for housemates and couples. See what’s safe to spend after setting aside money for bills.',
    status: 'Open beta',
    palette: 'money',
    featured: true,
    link: { href: 'https://yamira.app/', label: 'Explore Yamira' },
  },
  {
    name: 'accoworks.dev',
    summary: 'The site you’re reading and the publishing system behind Field Notes.',
    palette: 'site',
    featured: true,
    status: 'Live, open source',
    link: { href: 'https://github.com/albertchristianco-sudo/accoworks-dev', label: 'View the source' },
  },
  {
    name: 'Flame & Finish systems',
    summary: 'Our team checks stock, reviews orders and prepares reports for the building materials business.',
    palette: 'business',
    status: 'Active, internal',
  },
  {
    name: 'Gym programming automation',
    palette: 'training',
    summary: 'Reduces repetitive platform entry while keeping programming decisions with the coach.',
    status: 'Active, internal',
  },
];

export const atHome = 'I also tinker with home servers and the solar setup at home.';
