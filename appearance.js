(() => {
  const key = 'labpal.appearance.v1';
  const root = document.documentElement;
  const accents = { auto: '', teal: '#14b8a6', blue: '#3899ef', violet: '#a78bfa', orange: '#f59e0b' };
  const defaults = { mode: 'system', accent: 'auto', typeface: 'system' };
  const prefs = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (['light', 'dark', 'system'].includes(saved?.mode)) prefs.mode = saved.mode;
    if (Object.hasOwn(accents, saved?.accent)) prefs.accent = saved.accent;
    if (['system', 'serif', 'mono'].includes(saved?.typeface)) prefs.typeface = saved.typeface;
  } catch { /* Storage can be disabled for local files. */ }

  const system = matchMedia('(prefers-color-scheme: light)');
  system.addEventListener('change', apply);
  function apply() {
    root.dataset.mode = prefs.mode === 'system' ? (system.matches ? 'light' : 'dark') : prefs.mode;
    root.dataset.typeface = prefs.typeface;
    root.style.setProperty('--chosen-accent', accents[prefs.accent]);
  }
  apply();

  document.addEventListener('DOMContentLoaded', () => {
    const dialog = document.getElementById('appearance');
    const form = dialog.querySelector('form');
    function syncControls() {
      for (const name of Object.keys(defaults)) form.elements[name].value = prefs[name];
    }
    function save() {
      apply();
      try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* Session only. */ }
    }
    syncControls();
    document.getElementById('appearanceBtn').onclick = () => dialog.showModal();
    form.onchange = () => {
      Object.assign(prefs, Object.fromEntries(new FormData(form)));
      save();
    };
    document.getElementById('resetLook').onclick = () => {
      Object.assign(prefs, defaults);
      syncControls();
      save();
    };
  });
})();
