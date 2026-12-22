/* Ghost Job Detector — service worker. Its only job is to open the welcome page once, after install. */
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('popup/welcome.html') });
});
