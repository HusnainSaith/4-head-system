import { Button } from "@/components/ui/button";
import {
  printDocument,
  reportDocument,
  escapePrintText,
} from "@/lib/print-document";

export function PrintReportButton({
  disabled = false,
}: {
  disabled?: boolean;
}) {
  return (
    <Button
      variant="outline"
      disabled={disabled}
      onClick={(event) => {
        const main = event.currentTarget.closest("main");
        if (!main) return;
        const title = main.querySelector("h1")?.textContent || "Report";
        const dates = Array.from(
          main.querySelectorAll<HTMLInputElement>('input[type="date"]'),
        )
          .map((i) => i.value)
          .filter(Boolean);
        const filters = Array.from(
          main.querySelectorAll('select,[role="combobox"]'),
        )
          .map((e) =>
            e instanceof HTMLSelectElement
              ? e.selectedOptions[0]?.textContent
              : e.textContent,
          )
          .filter(Boolean);
        const clone = main.cloneNode(true) as HTMLElement;
        clone.firstElementChild?.remove();
        clone
          .querySelectorAll('form,button,svg,[role="dialog"],script,style')
          .forEach((e) => e.remove());
        clone
          .querySelectorAll('input,select,[role="combobox"]')
          .forEach((e) => e.parentElement?.remove());
        void printDocument(
          reportDocument(
            title,
            `<style>.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.grid>div{padding:10px;border:1px solid #d6deea;border-radius:6px;margin-bottom:10px}table{margin:16px 0}.overflow-auto,.overflow-x-auto{overflow:visible!important}h2,h3{font-size:15px;margin:12px 0}</style><header><div class="brand">4Head Poultry ERP / Reports</div><h1>${escapePrintText(title)}</h1><p>${dates.length ? dates.map(escapePrintText).join(" to ") : "All recorded dates"}${filters.length ? " · " + filters.map(escapePrintText).join(" / ") : ""} · Amounts in Rs.</p></header>${clone.innerHTML}`,
            true,
          ),
          true,
        );
      }}
    >
      Print report
    </Button>
  );
}
