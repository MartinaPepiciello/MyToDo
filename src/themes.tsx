import type { Ent } from '../shared/model.ts';
// name: [hue, strength]. Every list theme is derived from these two numbers, in light and dark.
export const THEMES: Record<string, [number, number]> = {
  lagoon: [195, 0.095], forest: [160, 0.09], moss: [128, 0.1], lime: [115, 0.13], olive: [105, 0.075], amber: [75, 0.12], apricot: [58, 0.12], coral: [35, 0.15], brick: [27, 0.13], rose: [12, 0.15],
  magenta: [345, 0.16], orchid: [325, 0.15], plum: [310, 0.12], iris: [290, 0.15], indigo: [272, 0.15], cobalt: [260, 0.15], sky: [235, 0.115], ocean: [222, 0.09], stone: [70, 0.02], slate: [250, 0.03],
};
const SMART_THEME: Record<string, string> = { myday: 'lagoon', tomorrow: 'indigo', important: 'rose', planned: 'forest', due: 'coral', all: 'ocean', completed: 'moss', assigned: 'iris', calendar: 'forest', search: 'slate' };
export const themeOf = (view: string, l?: Ent) => { const k = l?.theme || SMART_THEME[view] || 'lagoon'; return THEMES[k] || THEMES.lagoon; };
export const themeStyle = ([h, c]: [number, number]) => ({ '--h': h, '--c': c });
/** Layered ridges fading into mist: the app's own scenery, tinted by the list color. */
export const Hills = () => <svg class="hills" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <path d="M0 190 C120 150 190 120 300 150 S470 230 600 170 780 60 900 110 1090 190 1200 130 V420 H0Z" /><path d="M0 260 C90 230 210 190 340 235 S560 300 690 245 900 160 1010 205 1130 250 1200 225 V420 H0Z" />
  <path d="M0 315 C150 270 260 300 380 318 S620 340 760 300 980 250 1090 285 1160 305 1200 295 V420 H0Z" /><path d="M0 372 C140 340 300 345 450 368 S760 385 900 350 1110 335 1200 352 V420 H0Z" /></svg>;
