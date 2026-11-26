export type IconName =
  | 'dumbbell'
  | 'arms'
  | 'chest'
  | 'core'
  | 'legs'
  | 'pump'
  | 'flame'
  | 'crown'
  | 'globe'
  | 'star'
  | 'forge'
  | 'clones'
  | 'gravity'
  | 'trophy'
  | 'codex'
  | 'rebirth'
  | 'soundOn'
  | 'soundOff'
  | 'close'
  | 'bolt'
  | 'lock'
  | 'check'
  | 'arrowLeft'
  | 'arrowRight'
  | 'alert'
  | 'play'
  | 'refresh'
  | 'plus'
  | 'minus'
  | 'copy'
  | 'key'
  | 'help';

const ICON_BODIES: Record<IconName, string> = {
  dumbbell:
    '<path d="M2 9.5h2.5v5H2zM5 7h2.5v10H5zM7.5 11h9v2h-9zM16.5 7H19v10h-2.5zM19.5 9.5H22v5h-2.5z" fill="currentColor"/><rect x="8.5" y="10.2" width="7" height="3.6" rx="1" fill="currentColor" opacity="0.35"/>',
  arms:
    '<path d="M16.5 4.5c2 0 3.5 1.5 3.5 3.5 0 1.4-.8 2.6-2 3.1v1.7c0 3.2-2.6 5.7-5.8 5.7H6.2C4.4 18.5 3 17.1 3 15.3c0-1.5 1-2.8 2.4-3.1l4.8-1.1c.6-2.3 2.7-4.1 5.1-4.1h1.2z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M8 14.5c1.6-1.4 4.1-1.4 5.7 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  chest:
    '<path d="M4 7.5c0-1.4 1.2-2.5 2.6-2.5h10.8C18.8 5 20 6.1 20 7.5v3.8c0 3-2.5 5.4-5.5 5.4H13v2.3h-2v-2.3H9.5C6.5 16.7 4 14.3 4 11.3V7.5z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/><path d="M12 5.2v11.5M7 9.5h3M14 9.5h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  core:
    '<path d="M6.5 4.5h11l-1.3 15H7.8L6.5 4.5z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/><path d="M12 5v14M8.5 9.2h7M8.8 13.4h6.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  legs:
    '<path d="M7 4h4l1.2 6.5 2.8 3.5v6h-3.4v-5l-2.3-2.6L8 20H4.5l1.6-8.8L7 4zM14.5 4H18l1.2 7.2-1.8 8.8H14l1.2-7.5L14.5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  pump:
    '<path d="M13.2 2L5.5 13h5.3l-1.2 9 8.9-11.5h-5.3L13.2 2z" fill="currentColor"/>',
  flame:
    '<path d="M12.6 2.2c.4 2.8-1.4 4.4-2.5 6-.9 1.3-.9 2.9 0 4.1.6.8 1.7.8 2.2-.1.5-.8.6-1.9.3-3 2.7 1.3 4.6 4.1 4.6 7.1 0 3.3-2.6 5.7-5.8 5.7S5.6 19.6 5.6 16.3c0-3.7 2.8-6.4 4.6-9.5.9-1.5 1.5-3 2.4-4.6z" fill="currentColor"/>',
  crown:
    '<path d="M3.2 18.5L2.2 7.2l5.2 4.3L12 5l4.6 6.5 5.2-4.3-1 11.3H3.2z" fill="currentColor"/><rect x="4" y="19.5" width="16" height="2.2" rx="1" fill="currentColor"/>',
  globe:
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.1"/><ellipse cx="12" cy="12" rx="4.2" ry="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.4 9.2h17.2M3.4 14.8h17.2" stroke="currentColor" stroke-width="1.8"/>',
  star:
    '<path d="M12 2.4l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.2l-5.8 3.1 1.1-6.5L2.6 9.2l6.5-.9L12 2.4z" fill="currentColor"/>',
  forge:
    '<path d="M14.7 6.3a4.6 4.6 0 0 0-5.8 5.8L4 17l3 3 4.9-4.9a4.6 4.6 0 0 0 5.8-5.8l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6z" fill="currentColor"/><path d="M18.5 15.5l2 2-2.5 2.5-2-2z" fill="currentColor"/>',
  clones:
    '<circle cx="8" cy="7.5" r="2.7" fill="currentColor"/><path d="M3.5 18.5c0-2.7 2-4.7 4.5-4.7s4.5 2 4.5 4.7" fill="currentColor"/><circle cx="16" cy="7.5" r="2.7" fill="currentColor" opacity="0.68"/><path d="M13.5 14c2.7.2 4.8 2 4.8 4.5h-4.8" fill="currentColor" opacity="0.68"/>',
  gravity:
    '<circle cx="12" cy="12" r="3.4" fill="currentColor"/><ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-28 12 12)" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.4v2.8M12 18.8v2.8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  trophy:
    '<path d="M7 4h10v5.5a5 5 0 0 1-10 0V4z" fill="currentColor"/><path d="M7 5.5H4a2 2 0 0 0-2 2v1a3.5 3.5 0 0 0 3.5 3.5H7M17 5.5h3a2 2 0 0 1 2 2v1a3.5 3.5 0 0 1-3.5 3.5H17" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 14.5v3.5M8.5 20h7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  codex:
    '<path d="M4.5 4.2A2.2 2.2 0 0 1 6.7 2H19.5v18H6.7a2.2 2.2 0 0 0-2.2 2.2V4.2z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/><path d="M4.5 19.8A2.2 2.2 0 0 1 6.7 17.6h12.8M8.8 7h7.2M8.8 11h5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  rebirth:
    '<path d="M12 2.5l2.1 5.6L19.8 6l-2.1 5.6L22 12l-4.3 2.4 2.1 5.6-5.7-2.1L12 22l-2.1-4.1L4.2 20l2.1-5.6L2 12l4.3-.4L4.2 6l5.7 2.1L12 2.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.8" fill="currentColor"/>',
  soundOn:
    '<path d="M4 9.5h4.2L13.5 5v14l-5.3-4.5H4V9.5z" fill="currentColor"/><path d="M16.8 8.6a5 5 0 0 1 0 6.8M19.5 6a8.6 8.6 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
  soundOff:
    '<path d="M4 9.5h4.2L13.5 5v14l-5.3-4.5H4V9.5z" fill="currentColor"/><path d="M17 9l4 6M21 9l-4 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  close:
    '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  bolt:
    '<path d="M14.2 2.2L6.4 13h5l-1.5 8.8L18.4 11h-5l.8-8.8z" fill="currentColor"/>',
  lock:
    '<rect x="5" y="10.5" width="14" height="10.5" rx="2.2" fill="currentColor"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  check:
    '<path d="M4.8 12.6l4.6 4.6 9.8-10.2" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowLeft:
    '<path d="M15.5 4.8L8.2 12l7.3 7.2" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowRight:
    '<path d="M8.5 4.8l7.3 7.2-7.3 7.2" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
  alert:
    '<path d="M12 3.2L2.4 20h19.2L12 3.2z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 9.5v5.2" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.2" fill="currentColor"/>',
  play:
    '<path d="M6.8 4.4L19.6 12 6.8 19.6V4.4z" fill="currentColor"/>',
  refresh:
    '<path d="M19.2 8.2A7.8 7.8 0 0 0 5.5 7.4M4.8 15.8a7.8 7.8 0 0 0 13.7.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M19.8 3.8v4.8H15M4.2 20.2v-4.8H9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  plus:
    '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  minus:
    '<path d="M5 12h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  copy:
    '<rect x="9" y="9" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
  key:
    '<circle cx="8" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12.2 12H21M17.5 12v3.2M20.5 12v2.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  help:
    '<circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M9.4 9.2a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.1-2.6 3.7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.2" r="1.2" fill="currentColor"/>',
};

export function iconSvg(name: IconName, className = ''): string {
  const cls = className ? `ui-icon ${className}` : 'ui-icon';
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON_BODIES[name]}</svg>`;
}
