const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function reveal() {
  if (reduced.matches || !window.Motion) return;
  const elements = document.querySelectorAll('.hero:not([hidden]) .hero-layout > *, main section:not([hidden]) .wrap > :first-child');
  window.Motion.animate(elements, { y: [12, 0] }, { duration: 0.52, delay: window.Motion.stagger(0.05) });
}
window.addEventListener('pageshow', reveal);

const menu = document.querySelector('.menu-toggle');
function toggleMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.textContent = open ? 'Close' : 'Menu';
}
menu.addEventListener('click', () => toggleMenu(menu.getAttribute('aria-expanded') === 'false'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    toggleMenu(false);
    menu.focus();
  }
});

const card = document.getElementById('print-card');
card.addEventListener('click', () => {
  const expanded = card.getAttribute('aria-expanded') === 'false';
  card.setAttribute('aria-expanded', String(expanded));
  document.getElementById('card-records').hidden = !expanded;
  card.querySelector('.print-face').hidden = expanded;
  document.getElementById('card-action').textContent = expanded ? 'View print ↗' : 'View fields ↗';
  if (!reduced.matches && window.Motion) {
    window.Motion.animate(card, {rotate: [-2,1,-2], y: [0,-8,0]}, { duration: .45 });
  }
});
