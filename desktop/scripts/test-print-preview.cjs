const { app, BrowserWindow, dialog } = require("electron");
const fs = require("fs"),
  path = require("path"),
  assert = require("assert/strict");
const root = path.resolve(__dirname, "../.."),
  out = path.join(root, "qa-artifacts/printing-1.0.30");
app.setPath("userData", path.join(out, "test-profile"));
app.commandLine.appendSwitch("disable-gpu");
const moduleRoot =
  process.env.FOURHEAD_PRINT_PACKAGE_ROOT || path.join(__dirname, "..");
const { registerPrinting } = require(path.join(moduleRoot, "printing.cjs"));
let main;
registerPrinting(() => main);
const checks = [];
let saved;
const wait = async (fn) => {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("Preview operation timed out");
};
app.on("browser-window-created", (_e, win) => {
  win.webContents.getPrintersAsync = async () => [
    { name: "OneNote for Windows 10", isDefault: true },
    { name: "Microsoft Print to PDF" },
    { name: "Fax" },
    { name: "QA printer", displayName: "QA printer" },
    {
      name: "QA secondary printer",
      displayName: "Second attached printer",
      isDefault: false,
    },
  ];
});
app.whenReady().then(async () => {
  try {
    main = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(moduleRoot, "print-bridge.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    await main.loadURL("data:text/html,<h1>Print integration test</h1>");
    for (const name of ["statement", "statement-multipage", "day-book"]) {
      const html = fs.readFileSync(path.join(out, name + ".html"), "utf8");
      await main.webContents.executeJavaScript(
        `window.desktopPrinting.open(${JSON.stringify(html)},${name === "day-book"})`,
      );
      const win = BrowserWindow.getAllWindows().find((w) => w !== main);
      assert(win);
      win.hide();
      await wait(() =>
        win.webContents.executeJavaScript(
          "document.querySelector('#printer')?.value === 'QA printer' && document.body.dataset.previewReady === 'true'",
        ),
      );
      await wait(() =>
        win.webContents.executeJavaScript(
          "document.body.dataset.pdfLoaded === 'true'",
        ),
      );
      assert.deepEqual(await win.webContents.executeJavaScript(
        "Array.from(document.querySelector('#printer').options, option => option.value)",
      ), ["QA printer", "QA secondary printer", "Microsoft Print to PDF"]);
      if (name === "statement") {
        win.show();
        await new Promise((resolve) => setTimeout(resolve, 500));
        win.webContents.debugger.attach("1.3");
        const screenshot = await Promise.race([
          win.webContents.debugger.sendCommand("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: false,
            fromSurface: false,
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(Error("Preview screenshot timeout")), 6000),
          ),
        ]);
        fs.writeFileSync(
          path.join(out, "sidebar-preview.png"),
          Buffer.from(screenshot.data, "base64"),
        );
        win.webContents.debugger.detach();
      }
      await win.webContents.executeJavaScript(
        "document.getElementById('printer').value='QA secondary printer'",
      );
      let captured;
      win.webContents.print = (options, callback) => {
        captured = options;
        callback(true);
      };
      await win.webContents.executeJavaScript(
        `document.getElementById('copies').value='3';document.getElementById('pages').value='1-2, 4';document.getElementById('duplex').value='shortEdge';document.getElementById('per-sheet').value='2';document.getElementById('print-form').requestSubmit()`,
      );
      await wait(() => !!captured);
      assert.equal(captured.copies, 3);
      assert.equal(captured.deviceName, "QA secondary printer");
      assert.equal(captured.duplexMode, "shortEdge");
      assert.equal(captured.pagesPerSheet, 2);
      assert.deepEqual(captured.pageRanges, [
        { from: 0, to: 1 },
        { from: 3, to: 3 },
      ]);
      checks.push({ document: name, copiesDuplexAndPageRangesMapped: true });
      win.webContents.print = (_options, callback) =>
        callback(false, "Print job canceled");
      await win.webContents.executeJavaScript(
        "document.getElementById('system').click()",
      );
      await wait(() =>
        win.webContents.executeJavaScript(
          "document.getElementById('print-status').textContent.includes('cancelled')",
        ),
      );
      checks.push({ document: name, cancelDoesNotReportSuccess: true });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: path.join(out, name + ".pdf"),
      });
      await win.webContents.executeJavaScript(
        "document.getElementById('pages').value='';document.getElementById('per-sheet').value='1';document.getElementById('save-pdf').click()",
      );
      await wait(() =>
        win.webContents.executeJavaScript(
          "document.getElementById('print-status').textContent.includes('PDF saved successfully')",
        ),
      );
      assert(fs.statSync(path.join(out, name + ".pdf")).size > 1000);
      await win.webContents.executeJavaScript(
        "document.getElementById('print-toolbar').style.display='none'",
      );
      await win.setContentSize(name === "day-book" ? 1120 : 820, 1000);
      const overflow = await win.webContents.executeJavaScript(
        "Array.from(document.querySelectorAll('td')).filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.innerText).slice(0,5)",
      );
      assert.deepEqual(overflow, [], `Overflow in ${name}: ${overflow}`);
      if (name === "day-book") {
        await win.webContents.executeJavaScript(
          "document.getElementById('orientation').value='portrait';document.getElementById('orientation').dispatchEvent(new Event('change'))",
        );
        win.setContentSize(740, 1000);
        const portraitOverflow = await win.webContents.executeJavaScript(
          "Array.from(document.querySelectorAll('td')).some(e=>e.scrollWidth>e.clientWidth+2)",
        );
        assert.equal(
          portraitOverflow,
          false,
          "Day book portrait layout overflows",
        );
      }
      await win.webContents.executeJavaScript(
        "document.getElementById('print-toolbar').style.display=''",
      );
      await win.setContentSize(420, 800);
      const mobileFits = await win.webContents.executeJavaScript(
        "document.body.scrollWidth <= window.innerWidth + 2",
      );
      assert(mobileFits, "Print controls overflow at mobile width");
      checks.push({
        document: name,
        pdfExport: true,
        screenCellOverflow: false,
        mobileControlsFit: true,
      });
      win.destroy();
    }
    const other = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(moduleRoot, "print-bridge.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    await other.loadURL("data:text/html,Untrusted");
    const denied = await other.webContents.executeJavaScript(
      "window.desktopPrinting.open('<html><head></head><body>test</body></html>').then(()=>false,()=>true)",
    );
    assert(denied);
    other.destroy();
    checks.push({ untrustedWindowPrintRejected: true });
    fs.writeFileSync(
      path.join(out, "integration.json"),
      JSON.stringify(
        { passed: true, moduleRoot, physicalPrintJobsSent: 0, checks },
        null,
        2,
      ),
    );
    console.log(JSON.stringify({ passed: true, checks }, null, 2));
  } catch (error) {
    console.error(error.stack);
    process.exitCode = 1;
  } finally {
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
    app.exit(process.exitCode || 0);
  }
});
