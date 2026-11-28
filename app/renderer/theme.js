// Applies the saved theme before the first paint.
(function () {
  var t = 'normal';
  try { var v = JSON.parse(localStorage.getItem('tl.theme')); if (v === 'light' || v === 'neon' || v === 'normal') t = v; } catch (e) {}
  document.documentElement.setAttribute('data-theme', t);
})();
