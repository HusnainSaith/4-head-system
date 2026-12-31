const { BrowserWindow, ipcMain, dialog, screen } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { printOptions } = require("./print-options.cjs");

const printerLabel = (printer) => `${printer.name} ${printer.displayName || ""}`;
const isReportPrinter = (printer) => !/\bonenote\b|\bfax\b/i.test(printerLabel(printer));
const printerPriority = (printer) => {
  if (/\bpdf\b|\bxps\b/i.test(printerLabel(printer))) return 2;
  return printer.isDefault ? 0 : 1;
};

function registerPrinting(getMainWindow) {
  const previews = new Map(),
    busy = new Set();
  const preview = (event) => {
    const item = previews.get(event.sender.id);
    if (!item || event.senderFrame !== event.sender.mainFrame)
      throw Error("Print preview is no longer available");
    return item;
  };
  ipcMain.handle("print:open", async (event, html, landscape) => {
    const parent = getMainWindow();
    if (
      !parent ||
      event.sender !== parent.webContents ||
      event.senderFrame !== event.sender.mainFrame
    )
      throw Error("Unauthorized print request");
    if (
      typeof html !== "string" ||
      html.length > 20_000_000 ||
      !html.includes("<body")
    )
      throw Error("Invalid print document");
    const area = screen.getDisplayMatching(parent.getBounds()).workAreaSize;
    const win = new BrowserWindow({
      parent,
      width: Math.min(1180, area.width - 32),
      height: Math.min(900, area.height - 32),
      minWidth: 420,
      minHeight: 500,
      show: false,
      title: "4Head — Print preview",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "print-preview-preload.cjs"),
        partition: "print-preview",
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    previews.set(win.webContents.id, { win, landscape: !!landscape });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    const id = win.webContents.id;
    win.on("closed", () => {
      previews.delete(id);
      busy.delete(id);
    });
    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none'; form-action 'none'; base-uri 'none'">`;
    try {
      await win.loadURL(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(
            html.replace(/<head[^>]*>/i, (match) => match + csp),
          ),
      );
      win.show();
    } catch (error) {
      win.destroy();
      throw error;
    }
  });
  ipcMain.handle("print:init", async (event) => {
    const { win, landscape } = preview(event);
    const printers = (await win.webContents.getPrintersAsync())
      .filter(isReportPrinter)
      .sort((left, right) => printerPriority(left) - printerPriority(right));
    return { landscape, printers };
  });
  ipcMain.handle("print:render", async (event, value) => {
    const { win } = preview(event);
    const options = printOptions(value);
    const pdf = await win.webContents.printToPDF({
      pageSize: options.pageSize,
      landscape: options.landscape,
      printBackground: true,
      preferCSSPageSize: true,
      scale: options.scaleFactor / 100,
      margins: { top: 0.47, bottom: 0.47, left: 0.47, right: 0.47 },
    });
    const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) || [])
      .length;
    return { pages: pages || 1 };
  });
  ipcMain.handle("print:submit", async (event, value) => {
    const { win } = preview(event),
      id = event.sender.id;
    if (busy.has(id)) throw Error("A print job is already being prepared");
    const options = printOptions(value);
    const printers = await win.webContents.getPrintersAsync();
    if (!printers.some((p) => p.name === options.deviceName && isReportPrinter(p)))
      throw Error("Select an available report printer or use Save PDF.");
    busy.add(id);
    try {
      return await new Promise((resolve) =>
        win.webContents.print(options, (success, reason) =>
          resolve({
            success,
            message: success
              ? "Print job sent to the printer. Check the printer queue for completion."
              : reason === "Print job canceled"
                ? "Printing cancelled."
                : `Printing failed: ${reason || "Unknown printer error"}`,
          }),
        ),
      );
    } finally {
      busy.delete(id);
    }
  });
  ipcMain.handle("print:pdf", async (event, value) => {
    const { win } = preview(event),
      id = event.sender.id;
    if (busy.has(id)) throw Error("A print job is already being prepared");
    const options = printOptions(value);
    busy.add(id);
    try {
      const result = await dialog.showSaveDialog(win, {
        title: "Save report as PDF",
        defaultPath: "4Head-report.pdf",
        filters: [{ name: "PDF document", extensions: ["pdf"] }],
      });
      if (result.canceled || !result.filePath)
        return { message: "PDF save cancelled." };
      const pdf = await win.webContents.printToPDF({
        pageSize: options.pageSize,
        landscape: options.landscape,
        printBackground: true,
        preferCSSPageSize: true,
        scale: options.scaleFactor / 100,
        pageRanges: value.pages || "",
        displayHeaderFooter: true,
        headerTemplate: "<span></span>",
        footerTemplate:
          '<div style="font:9px Arial;width:100%;text-align:center;color:#64748b">4Head Poultry ERP · Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
        margins: { top: 0.47, bottom: 0.55, left: 0.47, right: 0.47 },
      });
      await fs.writeFile(result.filePath, pdf);
      return {
        message:
          "PDF saved successfully. Copies, duplex and pages per sheet apply to printer jobs.",
      };
    } finally {
      busy.delete(id);
    }
  });
}
module.exports = { registerPrinting };
