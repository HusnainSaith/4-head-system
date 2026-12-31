import { toast } from "sonner";

declare global {
  interface Window {
    desktopPrinting?: {
      open: (html: string, landscape?: boolean) => Promise<void>;
    };
  }
}

export const escapePrintText = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

export const reportStyles = `
@page{size:A4 portrait;margin:12mm}
*{box-sizing:border-box}body{font:11px/1.45 Arial,sans-serif;color:#17233a;background:white;margin:0;padding:24px}
header{border-bottom:2px solid #17233a;padding-bottom:14px;margin-bottom:18px}
.brand{font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#64748b}h1{font-size:24px;margin:5px 0}h2{font-size:17px;margin:5px 0}p{margin:4px 0;color:#526078}
.summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:16px 0}.summary>div{border:1px solid #d6deea;border-radius:6px;padding:10px}.summary strong{display:block;font-size:14px;margin-top:5px;color:#17233a}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-variant-numeric:tabular-nums}th{font-size:9px;text-transform:uppercase;letter-spacing:.3px;background:#edf1f7;color:#34435d}th,td{padding:8px 6px;border-bottom:1px solid #d6deea;text-align:right;vertical-align:top;overflow-wrap:anywhere}th:first-child,td:first-child{text-align:left}tbody tr:nth-child(even){background:#f8fafc}thead{display:table-header-group}tfoot{display:table-row-group;font-weight:bold}tr{break-inside:avoid}tfoot td{border-top:2px solid #17233a}.text{text-align:left}.closing{font-size:15px;border:1px solid #17233a;padding:12px;margin-top:18px;break-inside:avoid}.footnote{font-size:9px;margin-top:14px}a{color:inherit;text-decoration:none}
.party-statement tbody td:nth-child(4),.party-statement tbody td:nth-child(5),.party-statement tbody td:nth-child(6),.party-statement tbody td:nth-child(7){font-size:9.5px;white-space:nowrap}
.party-statement tfoot td:nth-child(2),.party-statement tfoot td:nth-child(3){font-size:9px;white-space:nowrap}
@media screen{body{max-width:1120px;margin:auto}table{font-size:11px}}
@media print{body{padding:0!important;max-width:none!important}h1,h2{break-after:avoid}.summary{break-inside:avoid}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;

export function reportDocument(
  title: string,
  content: string,
  landscape = false,
) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapePrintText(title)}</title><style>${reportStyles}${landscape ? "@page{size:A4 landscape}" : ""}</style></head><body>${content}</body></html>`;
}

export async function printDocument(html: string, landscape = false) {
  try {
    if (window.desktopPrinting) {
      await window.desktopPrinting.open(html, landscape);
      return;
    }
    const frame = document.createElement("iframe");
    frame.title = "Print preview";
    frame.style.cssText =
      "position:fixed;left:-10000px;top:0;width:1000px;height:800px;border:0";
    const cleanup = () => frame.remove();
    frame.onload = async () => {
      const win = frame.contentWindow;
      if (!win) {
        cleanup();
        return;
      }
      await win.document.fonts?.ready;
      win.addEventListener("afterprint", cleanup, { once: true });
      win.focus();
      win.print();
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
    setTimeout(cleanup, 300000);
  } catch (error) {
    toast.error(
      error instanceof Error
        ? error.message
        : "Print preview could not be opened",
    );
  }
}
