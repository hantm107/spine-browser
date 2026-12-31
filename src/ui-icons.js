// Small line icons shared by the library and importer. No external font or network dependency.
const iconPaths = {
    rig: 'M6 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6Zm12 12a3 3 0 1 0 0 6 3 3 0 1 0 0-6ZM8.8 7 18 9l-2 6.5M7 9l2 9 6.4-2M8 8l8 8',
    folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm0 4h18',
    refresh: 'M20 10a8 8 0 1 0-.3 5M20 4v6h-6',
    export: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    restore: 'M12 15V3M7 8l5-5 5 5M4 15v5h16v-5',
    import: 'M4 3v4a4 4 0 0 0 4 4h4m8-8v4a4 4 0 0 1-4 4h-4v10m-5-5 5 5 5-5',
    swap: 'M3 8h18l-4-4m4 12H3l4 4',
    all: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
    favorites: 'm12 2 3 6.4 7 1-5 5 1.1 7-6.1-3.3-6.1 3.3 1.1-7-5-5 7-1Z',
    append: 'm12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
    tag: 'M3 4h8l10 10-7 7L3 10Zm4 3v.5',
    add: 'M12 5v14M5 12h14',
    search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm5 12 6 6',
    list: 'M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11',
    external: 'M14 3h7v7m0-7L10 14m0-9H4v15h15v-6',
    info: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18Zm0 8v5m0-9v.4',
    restart: 'M4 10a8 8 0 1 1 .3 5M4 4v6h6',
    previous: 'M5 5v14M19 5 9 12l10 7Z',
    next: 'M19 5v14M5 5l10 7-10 7Z',
    play: 'M7 4v16l13-8Z',
    pause: 'M7 5h3v14H7zm7 0h3v14h-3z',
    camera: 'M3 7h4l2-3h6l2 3h4v13H3Zm9 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7',
    film: 'M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m10 0h4M3 15h4m10 0h4',
    check: 'm4 12 5 5L20 6',
    settings: 'M3 7h3m6 0h9M3 17h9m6 0h3M9 4a3 3 0 1 0 0 6 3 3 0 1 0 0-6zm6 10a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z'
};
function uiIcon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','icon icon-'+name);
  path.setAttribute('d',iconPaths[name]);
  svg.append(path);
  return svg;
}
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(uiIcon(el.dataset.icon));
