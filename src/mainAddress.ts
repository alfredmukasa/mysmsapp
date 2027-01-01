// The address with www in front shows the same pages, but accounts, and with them most tools, live at the one without it.
if (location.hostname.startsWith('www.')) location.replace(location.href.replace('://www.', '://'));
export {};
