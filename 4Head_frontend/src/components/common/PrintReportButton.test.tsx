import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { PrintReportButton } from "./PrintReportButton";
it("opens the shared preview with report data and selected dates, without mutation controls", () => {
  const open = vi.fn().mockResolvedValue(undefined);
  window.desktopPrinting = { open };
  render(
    <main>
      <header>
        <h1>Profit report</h1>
        <PrintReportButton />
      </header>
      <div>
        <label>
          From
          <input type="date" defaultValue="2026-10-20" />
        </label>
      </div>
      <form>
        <button>Post to accounts</button>
      </form>
      <table>
        <tbody>
          <tr>
            <td>Revenue</td>
            <td>45,281,450</td>
          </tr>
        </tbody>
      </table>
    </main>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Print report" }));
  expect(open).toHaveBeenCalled();
  const html = open.mock.calls[0][0];
  expect(html).toContain("45,281,450");
  expect(html).toContain("2026-10-20");
  expect(html).not.toContain("Post to accounts");
  expect(html).not.toContain("<button");
  delete window.desktopPrinting;
});
