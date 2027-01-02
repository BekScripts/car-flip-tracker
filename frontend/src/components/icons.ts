/**
 * The line icons of docs/design/system.md, each the `d` of an SVG path in a 24 x 24 box. The tab
 * icons (home, banknote, briefcase, menu) are kept with their tabs in screens.ts.
 */
export const ICONS = {
  plus: 'M12 5v14M5 12h14',
  gavel: 'M14 4l6 6M11 7l6 6M12.5 5.5l-5 5M18.5 11.5l-5 5M10 13l-6 6',
  warning: 'M12 4 2.5 20h19zM12 10v4M12 17h.01',
  back: 'm15 6-6 6 6 6',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  undo: 'M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2',
  retry: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5',
  car: 'M5 17H3v-5l2-5h14l2 5v5h-2M3 12h18M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  camera: 'M3 8h4l2-3h6l2 3h4v11H3zM12 9.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5M9 13h6M9 17h6',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13M15.5 15.5 20 20',
} as const

export type IconName = keyof typeof ICONS
