/* Computer look: the yellow status strip becomes a small dot at the bottom of the side menu.
   Hovering shows the same words; pressing it opens the connections log (hidden from the menu). */
(function () {
  const d = document.createElement('a');
  d.className = 'sdot';
  d.href = '#mocks';
  document.querySelector('.top .in').appendChild(d);
  function dot() {
    const strip = document.querySelector('.demo');
    if (!strip) return;
    const parts = [...strip.querySelectorAll('#demo-text,#mode,#chan')].filter(x => !x.hidden && x.textContent.trim()).map(x => x.textContent.trim());
    const bad = strip.querySelector('.bad:not([hidden])');
    const live = strip.querySelector('#mode.on');
    d.dataset.s = bad ? 'bad' : live ? 'ok' : 'demo';
    d.textContent = bad ? 'בעיה בחיבור' : live ? 'מחובר' : 'נתוני דוגמה';
    d.title = parts.join(' · ');
  }
  dot();
  const strip = document.querySelector('.demo');
  if (strip) new MutationObserver(dot).observe(strip, { subtree: true, childList: true, characterData: true, attributes: true });
})();
