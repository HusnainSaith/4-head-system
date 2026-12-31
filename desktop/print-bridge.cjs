const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktopPrinting", {
  open: (html, landscape = false) =>
    ipcRenderer.invoke("print:open", html, landscape),
});
window.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== 'p') return;
  const button = Array.from(document.querySelectorAll('main button')).find(element =>
    /^print(?:\s|$)/i.test((element.textContent || element.getAttribute('aria-label') || element.title || '').trim()));
  if (button) { event.preventDefault(); if (!button.disabled) button.click(); }
}, true);
