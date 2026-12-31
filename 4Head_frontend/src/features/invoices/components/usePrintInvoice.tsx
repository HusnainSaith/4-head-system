import { useCallback, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { printDocument, reportDocument } from "@/lib/print-document";
import { toast } from "sonner";
import { getApiErrorMessage } from "@/lib/api-error";
import { useLazyGetInvoiceQuery } from "../invoicesApi";
import { InvoicePrintView } from "./InvoicePrintView";

export function usePrintInvoice() {
  const [fetchInvoice] = useLazyGetInvoiceQuery();
  const [isPrinting, setIsPrinting] = useState(false);
  const printInvoice = useCallback(
    async (id: string, preparedWindow?: Window | null) => {
      preparedWindow?.close();
      setIsPrinting(true);
      try {
        const response = await fetchInvoice(id).unwrap();
        const markup = renderToStaticMarkup(
          <InvoicePrintView
            invoice={response.data}
            companyName="4Head Poultry"
            companyAddress=""
            companyPhone=""
          />,
        ).replace(/<style[\s\S]*?<\/style>/g, "");
        await printDocument(
          reportDocument(response.data.invoiceNumber, markup),
        );
        toast.success("Invoice ready to print");
      } catch (error) {
        toast.error(getApiErrorMessage(error));
      } finally {
        setIsPrinting(false);
      }
    },
    [fetchInvoice],
  );
  return { printInvoice, isPrinting };
}
