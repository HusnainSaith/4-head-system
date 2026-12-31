const { ipcRenderer } = require("electron");
if (window.top === window && window.location.protocol === "data:")
  window.addEventListener("DOMContentLoaded", async () => {
    const content = document.createElement("div");
    content.id = "print-content";
    const article = document.createElement("article");
    while (document.body.firstChild)
      article.appendChild(document.body.firstChild);
    content.appendChild(article);
    document.body.appendChild(content);
    const reportBody = document.createElement("div");
    reportBody.className = "report-body";
    while (article.firstChild) reportBody.appendChild(article.firstChild);
    article.appendChild(reportBody);
    const toolbar = document.createElement("section");
    toolbar.id = "print-toolbar";
    toolbar.innerHTML = `<div class="print-heading"><strong>Print preview</strong><span>Choose your settings, then print or save a PDF.</span></div><form id="print-form"><label class="printer">Printer<select id="printer" required><option value="">Loading printers…</option></select></label><label>Copies<input id="copies" type="number" min="1" max="999" value="1" required></label><label>Pages<input id="pages" placeholder="All · e.g. 1-3, 5"></label><label>Print sides<select id="duplex"><option value="simplex">One-sided</option><option value="longEdge">Two-sided · long edge</option><option value="shortEdge">Two-sided · short edge</option></select></label><label>Orientation<select id="orientation"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label><label>Paper<select id="paper"><option>A4</option><option>Letter</option><option>Legal</option></select></label><label>Pages per sheet<select id="per-sheet">${[1, 2, 4, 6, 9, 16].map((n) => `<option>${n}</option>`).join("")}</select></label><label>Scale (%)<input id="scale" type="number" min="25" max="200" value="100" required></label><label>Color<select id="color"><option value="mono">Black and white</option><option value="color">Color</option></select></label><label class="check"><input id="collate" type="checkbox" checked> Collate copies</label><div class="print-actions"><button type="submit" id="print-submit">Print</button><button type="button" id="system">System dialog…</button><button type="button" id="save-pdf">Save PDF</button><button type="button" id="close-preview">Close</button></div></form><p class="print-help">Two-sided printing requires a duplex-capable printer. Long edge binds like a book; short edge flips like a calendar. Printer-specific trays and finishing are available in System dialog → Preferences.</p><p id="print-status" role="status" aria-live="polite"></p>`;
    const form = toolbar.querySelector("form");
    const advanced = document.createElement("details");
    advanced.className = "more-settings";
    advanced.innerHTML = "<summary>More settings</summary>";
    for (const id of ["paper", "per-sheet", "scale", "color", "collate"])
      advanced.appendChild(toolbar.querySelector("#" + id).closest("label"));
    form.insertBefore(advanced, form.querySelector(".print-actions"));
    advanced.appendChild(toolbar.querySelector("#save-pdf"));
    advanced.appendChild(toolbar.querySelector("#system"));
    toolbar.querySelector(".print-heading").innerHTML =
      '<strong>Print</strong><span id="sheet-count">Preparing preview…</span>';
    toolbar.querySelector("#close-preview").textContent = "Cancel";
    const viewer = document.createElement("div");
    viewer.id = "paper-preview";
    viewer.setAttribute("aria-label", "Document page preview");
    viewer.appendChild(content);
    document.body.appendChild(viewer);
    document.body.prepend(toolbar);
    const css = document.createElement("style");
    css.textContent = `
  html,body{height:100%;margin:0!important;max-width:none!important;padding:0!important;background:#e7e7e7;font:13px Arial,sans-serif;color:#202124}
  #print-content{width:100%;padding:24px;box-sizing:border-box}#print-content>article{width:var(--paper-width,794px);min-height:var(--paper-height,1122px);padding:45px;background:white;box-shadow:0 2px 8px #0002;margin:0 auto;box-sizing:border-box;zoom:var(--preview-zoom,1);font:11px/1.45 Arial,sans-serif}
  #paper-preview{position:fixed;left:300px;top:0;width:calc(100% - 300px);height:100%;border:0;background:#e7e7e7;overflow:auto}
  #print-toolbar{position:fixed;inset:0 auto 0 0;width:300px;background:white;padding:24px 22px 100px;overflow-y:auto;box-sizing:border-box;border-right:1px solid #ddd;z-index:2;font:13px/1.5 Arial,sans-serif}
  #print-toolbar *{box-sizing:border-box}#print-toolbar .print-heading{display:flex;flex-direction:column;padding-bottom:18px;border-bottom:1px solid #eee;margin-bottom:20px}#print-toolbar strong{font-size:20px}#sheet-count{font-size:12px;color:#5f6368}
  #print-form{display:flex;flex-direction:column;gap:19px;min-height:0}#print-toolbar label{display:flex;flex-direction:column;gap:8px;font-size:12px;font-weight:600;color:#3c4043}
  #print-toolbar input,#print-toolbar select{width:100%;min-width:0;border:1px solid #dadce0;background:#f5f5f5;border-radius:6px;padding:9px;font:12px Arial;color:#202124}#print-toolbar #copies{max-width:110px}
  #print-toolbar .check{flex-direction:row;align-items:center}#print-toolbar .check input{width:auto}.more-settings{font-size:12px}.more-settings summary{cursor:pointer;color:#1967d2;padding-bottom:8px}.more-settings label{margin:12px 0}
  #print-toolbar button{cursor:pointer;border:1px solid #dadce0;border-radius:6px;padding:10px 14px;background:white;color:#202124;font-weight:600}#print-toolbar #print-submit{background:#202124;color:white;border-color:#202124;flex:1}#print-toolbar #close-preview{flex:1}#print-toolbar button:disabled{opacity:.5;cursor:wait}
  #print-toolbar .print-actions{display:flex;gap:8px;position:fixed;bottom:0;left:0;width:300px;z-index:4;background:white;padding:16px 22px;margin:0;border-top:1px solid #eee}#print-toolbar #system{display:block;color:#1967d2;border:0;padding:10px 0;background:none;font-weight:normal}#print-toolbar #save-pdf{margin-top:8px}
  #print-toolbar .print-help{font-size:10px;color:#5f6368;line-height:1.5;margin:12px 0}#print-status{font-size:12px;min-height:18px;color:#202124}
  @media(max-width:650px){#print-toolbar{width:240px;padding:18px 18px 100px}#print-toolbar .print-actions{width:240px;padding:14px 18px}#paper-preview{left:240px;width:calc(100% - 240px)}}
  @media print{.report-body{zoom:1!important}html,body{font:11px/1.45 Arial,sans-serif!important;height:auto!important;background:white!important}#print-toolbar{display:none!important}#paper-preview{display:block!important;position:static!important;width:auto!important;height:auto!important;overflow:visible!important;background:white!important}#print-content{position:static!important;width:auto!important;overflow:visible!important;padding:0!important}#print-content>article{min-width:0!important;min-height:0!important;width:auto!important;padding:0!important;box-shadow:none!important;zoom:1!important}body{margin:0!important;padding:0!important;max-width:none!important}}
  `;
    document.head.appendChild(css);
    const pageStyle = document.createElement("style");
    document.head.appendChild(pageStyle);
    const el = (id) => document.getElementById(id),
      status = el("print-status");
    const settings = () => ({
      deviceName: el("printer").value,
      copies: Number(el("copies").value),
      pages: el("pages").value,
      duplexMode: el("duplex").value,
      landscape: el("orientation").value === "landscape",
      pageSize: el("paper").value,
      pagesPerSheet: Number(el("per-sheet").value),
      scaleFactor: Number(el("scale").value),
      color: el("color").value === "color",
      collate: el("collate").checked,
    });
    let jobRunning = false;
  let pageCount = 0,
      previewTask = Promise.resolve(),
      refreshTimer;
    const updateSheetCount = () => {
      let selected = pageCount;
      const ranges = el("pages").value.trim();
      if (ranges) {
        const chosen = new Set();
        for (const range of ranges.split(",")) {
          const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(range.trim());
          if (m)
            for (let n = +m[1]; n <= Math.min(+(m[2] || m[1]), pageCount); n++)
              chosen.add(n);
        }
        selected = chosen.size;
      }
      const sheets =
        Math.ceil(
          selected /
            Number(el("per-sheet").value) /
            (el("duplex").value === "simplex" ? 1 : 2),
        ) * Number(el("copies").value || 1);
      el("sheet-count").textContent = pageCount
        ? `${pageCount} ${pageCount === 1 ? "page" : "pages"} · ${sheets} ${sheets === 1 ? "sheet" : "sheets"} of paper`
        : "Preparing preview…";
    };
    const refreshPreview = () => {
      if (jobRunning) return;
      reportBody.style.zoom = String(Number(el("scale").value || 100) / 100);
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        previewTask = previewTask
          .catch(() => {})
          .then(async () => {
            await document.fonts.ready;
            const result = await ipcRenderer.invoke("print:render", settings());
            document.body.dataset.pdfLoaded = "true";
            pageCount = result.pages;
            updateSheetCount();
            document.body.dataset.previewReady = "true";
          })
          .catch((error) => {
            status.textContent =
              "Preview could not be generated: " + error.message;
          });
      }, 200);
    };
    const updatePage = () => {
      document.body.dataset.printOrientation = el("orientation").value;
      const sizes = {
        A4: [794, 1122],
        Letter: [816, 1056],
        Legal: [816, 1344],
      };
      let [width, height] = sizes[el("paper").value] || sizes.A4;
      if (el("orientation").value === "landscape")
        [width, height] = [height, width];
      content.style.setProperty("--paper-width", width + "px");
      content.style.setProperty("--paper-height", height + "px");
      content.style.setProperty(
        "--preview-zoom",
        String(
          Math.max(
            0.15,
            Math.min(
              1,
              (window.innerWidth -
                (window.innerWidth <= 650 ? 240 : 300) -
                48) /
                width,
            ),
          ),
        ),
      );
      pageStyle.textContent = `@page{size:${el("paper").value} ${el("orientation").value};margin:12mm}`;
      refreshPreview();
    };
    const run = async (mode, systemDialog = false) => {
      if (!el("print-form").reportValidity() && mode !== "pdf") return;
      jobRunning = true;clearTimeout(refreshTimer);
      const buttons = Array.from(toolbar.querySelectorAll("button")).filter((b) => !b.disabled);
      buttons.forEach((b) => (b.disabled = true));
      status.textContent =
        mode === "pdf" ? "Preparing PDF…" : "Sending print job…";
      try {
        await previewTask;
        await document.fonts.ready;
        const result = await ipcRenderer.invoke(
          mode === "pdf" ? "print:pdf" : "print:submit",
          { ...settings(), systemDialog },
        );
        status.textContent = result.message;
      } catch (error) {
        status.textContent = String(error.message || error).replace(
          /^Error invoking remote method '[^']+': Error: /,
          "",
        );
      } finally {
        buttons.forEach((b) => (b.disabled = false));
        jobRunning = false;refreshPreview();
      }
    };
    el("print-form").addEventListener("submit", (e) => {
      e.preventDefault();
      void run("print");
    });
    el("system").addEventListener("click", () => void run("print", true));
    el("save-pdf").addEventListener("click", () => void run("pdf"));
    el("close-preview").addEventListener("click", () => window.close());
    el("orientation").addEventListener("change", updatePage);
    window.addEventListener("resize", updatePage);
    el("paper").addEventListener("change", updatePage);
    el("scale").addEventListener("change", refreshPreview);
    for (const id of ["copies", "pages", "duplex", "per-sheet"])
      el(id).addEventListener("input", updateSheetCount);
    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "p") {
        event.preventDefault();
        void run("print", event.shiftKey);
      }
    });

    try {
      const info = await ipcRenderer.invoke("print:init");
      el("orientation").value = info.landscape ? "landscape" : "portrait";
      updatePage();
      el("printer").replaceChildren();
      for (const [index, printer] of info.printers.entries()) {
        const option = document.createElement("option");
        option.value = printer.name;
        option.textContent = printer.displayName || printer.name;
        option.selected = index === 0;
        el("printer").appendChild(option);
      }
      if (!info.printers.length) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "No printers found";
        el("printer").appendChild(option);
        el("print-submit").disabled = true;
        el("system").disabled = true;
        status.textContent =
          "No report printer is available. Use Save PDF to save the report.";
      }
    } catch (error) {
      status.textContent = error.message;
    }
  });
