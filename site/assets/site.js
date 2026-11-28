// witheringtodeath_ projects: download links and gentle reveal-on-scroll.
(function () {
  // The apps are attached to the newest GitHub release. Windows: Song-CSI-win-x64.zip, Mac: Song-CSI-mac-arm64.zip.
  // On github.io the user and repository come from the address; set SITE_REPO ("user/repo") if you use your own domain.
  var SITE_REPO = '';
  var ASSET_WIN = 'Song-CSI-win-x64.zip';
  var ASSET_MAC = 'Song-CSI-mac-arm64.zip';
  function repo() {
    if (SITE_REPO) return SITE_REPO;
    var host = location.hostname;
    if (!/\.github\.io$/i.test(host)) return '';
    var user = host.split('.')[0], first = location.pathname.split('/').filter(Boolean)[0] || '';
    var isPage = !first || first === 'song-csi' || first === 'coop-radar' || /\.html?$/i.test(first);
    return user + '/' + (isPage ? user + '.github.io' : first);
  }
  var r = repo();
  function link(sel, asset) {
    document.querySelectorAll(sel).forEach(function (a) {
      if (r) {
        a.href = 'https://github.com/' + r + '/releases/latest/download/' + asset;
      } else {
        a.title = 'The download link works once the site is on GitHub Pages with a release attached.';
      }
    });
  }
  link('[data-download]', ASSET_MAC);
  link('[data-download-win]', ASSET_WIN);
  document.querySelectorAll('[data-releases]').forEach(function (a) { a.href = r ? 'https://github.com/' + r + '/releases' : '#get-it'; });

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
  } else document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('in'); });
})();
