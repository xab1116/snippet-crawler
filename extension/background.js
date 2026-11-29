// Clicking the toolbar icon opens the crawler in the side panel. The side panel stays alive
// while it is open, which is what a long crawl needs (service workers get shut down).
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
