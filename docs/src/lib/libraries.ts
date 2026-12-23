export interface Library {
  id: 'btaffy' | 'bintl' | 'bi18n' | 'bsignalr';
  /** Display name, also the brand in the project switcher. */
  name: string;
  /** GitHub repository name; also the GitHub Pages path. */
  repoName: string;
  /** One line shown in the project switcher. */
  summary: string;
  repo: string;
  /** Published GitHub Pages site. */
  site: string;
  /** API docs URL, if the package is published to a registry. */
  apiDocs?: string;
  pkg: string;
  /** Branch the Pages workflow deploys from. */
  branch: string;
}

const OWNER = 'six-tech';

const make = (lib: Omit<Library, 'repo' | 'site'>): Library => ({
  ...lib,
  repo: `https://github.com/${OWNER}/${lib.repoName}`,
  site: `https://${OWNER.toLowerCase()}.github.io/${lib.repoName}/`,
});

export const libraries: Library[] = [
  make({
    id: 'btaffy',
    name: 'BTaffy',
    repoName: 'BTaffy',
    summary: 'Pure-Blood flexbox, grid, and block layout engine',
    pkg: 'btaffy',
    branch: 'main',
  }),
  make({
    id: 'bintl',
    name: 'BIntl',
    repoName: 'BIntl',
    summary: 'Pure-Blood CLDR/UCA locales, numbers, plurals, dates, and collation',
    pkg: 'bintl',
    branch: 'main',
  }),
  make({
    id: 'bi18n',
    name: 'Bi18n',
    repoName: 'Bi18n',
    summary: 'Pure-Blood Unicode MessageFormat 2 messages, bundles, and typed codegen',
    pkg: 'bi18n',
    branch: 'main',
  }),
  make({
    id: 'bsignalr',
    name: 'BSignalR',
    repoName: 'BSignalR',
    summary: 'Pure-Blood SignalR protocol, Sans-I/O server, HTTP host, client, and codegen',
    pkg: 'bsignalr_client',
    branch: 'main',
  }),
];

export const GITHUB_ORG = `https://github.com/${OWNER}`;

export const libraryById = (id: string): Library => {
  const lib = libraries.find((l) => l.id === id);
  if (!lib) throw new Error(`Unknown library: ${id}`);
  return lib;
};
