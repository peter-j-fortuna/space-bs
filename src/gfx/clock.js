// One clock for every animation in the world. With ?still in the address it stands still and tests step it by hand.
export const still = new URLSearchParams(location.search).has('still');
let t = 0;
export const now = () => (still ? t : performance.now());
export const advance = (ms) => { t += ms; };
