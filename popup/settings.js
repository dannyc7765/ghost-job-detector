/* Ghost Job Detector — settings page: age thresholds and hiding high-risk jobs. */
(function () {
  'use strict';

  const G = globalThis.GJD;
  const Store = globalThis.GJDStore;
  const form = document.getElementById('form');
  const message = document.getElementById('message');
  const names = Object.keys(G.DEFAULT_THRESHOLDS);

  function say(text, isError) {
    message.textContent = text;
    message.classList.toggle('error', Boolean(isError));
  }

  function fill(settings) {
    for (const name of names) form.elements[name].value = settings.thresholds[name];
    form.elements.hideHighRisk.checked = settings.hideHighRisk;
  }

  async function save(settings, done) {
    try {
      await Store.setSetting('preferences', settings);
      say(done);
    } catch (err) {
      say('Could not save. Try again.', true);
      console.warn('[Ghost Job Detector]', err);
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const thresholds = Object.fromEntries(names.map((name) => [name, form.elements[name].valueAsNumber]));
    const error = G.thresholdError(thresholds);
    if (error) return say(error, true);
    save({ thresholds, hideHighRisk: form.elements.hideHighRisk.checked }, 'Saved.');
  });

  form.addEventListener('input', () => say(''));

  document.getElementById('reset').addEventListener('click', () => {
    const defaults = G.normalizeSettings(null);
    fill(defaults);
    save(defaults, 'Defaults restored.');
  });

  // Changed elsewhere, such as "Clear all data" in the popup: don't leave old values here to be saved again.
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes['setting:preferences']) fill(G.normalizeSettings(changes['setting:preferences'].newValue));
  });

  Store.getSetting('preferences', null).then((saved) => fill(G.normalizeSettings(saved)));
})();
