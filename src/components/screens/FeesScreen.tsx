import { useLMS } from "../../context/useLMS";
import { formatCurrency } from "../../utils/academic";
import { PageHeader, SectionHeader, Metric, Badge } from "../ui/Workspace";

export function FeesScreen() {
  const { fees, selectInvoice, route } = useLMS();
  const transactions = route === "/transactions";
  const rows = transactions ? fees.filter((f) => f.status === "Paid") : fees;
  return (
    <section className="screen">
      <PageHeader
        title="Fees & receipts"
        description="Your fee history and outstanding balance across all semesters."
      />
      <dl className="fee-summary">
        {(["Paid", "Pending", "Overdue"] as const).map((status) => {
          const items = fees.filter((f) => f.status === status);
          return (
            <Metric
              key={status}
              className="panel"
              label={(status === "Pending" ? "Due" : status) + " fees"}
              value={formatCurrency(items.reduce((n, f) => n + f.amount, 0))}
              detail={
                items.length + " installment" + (items.length === 1 ? "" : "s")
              }
            />
          );
        })}
      </dl>
      <nav className="inline-actions" aria-label="Fee records">
        <a
          className={transactions ? "btn btn-secondary" : "btn btn-primary"}
          href="#/fees"
          aria-current={!transactions ? "page" : undefined}
        >
          My fees
        </a>
        <a
          className={transactions ? "btn btn-primary" : "btn btn-secondary"}
          href="#/transactions"
          aria-current={transactions ? "page" : undefined}
        >
          Transactions
        </a>
      </nav>
      <section>
        <SectionHeader
          title={transactions ? "Transactions" : "Installments"}
          detail={
            transactions
              ? "Completed payments and downloadable receipts."
              : "Select an unpaid invoice to review the local payment simulation."
          }
        />
        {!rows.length && (
          <p className="inline-note">
            {transactions
              ? "No payments recorded yet."
              : "No invoices issued yet."}
          </p>
        )}
        <p className="muted text-xs mb-3 md:hidden">
          Swipe the table to view amounts and status →
        </p>
        <div
          className="panel table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Fee history, scroll horizontally on smaller screens"
        >
          <table className="data-table">
            <caption className="sr-only">
              Fee installments, paid or due dates, amounts, and status
            </caption>
            <thead>
              <tr>
                <th scope="col">Installment</th>
                <th scope="col">Date</th>
                <th scope="col" className="amount">
                  Amount
                </th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td>
                    <strong className="font-semibold">
                      {item.description}
                    </strong>
                    <small>
                      {item.semester} · {item.invoiceNo}
                    </small>
                  </td>
                  <td>
                    {item.paidDate || item.dueDate}
                    <small>
                      {item.status === "Paid" ? "Paid on" : "Due on"}
                    </small>
                  </td>
                  <td className="amount">{formatCurrency(item.amount)}</td>
                  <td>
                    <Badge
                      tone={item.status === "Paid" ? "success" : "warning"}
                    >
                      {item.status}
                    </Badge>
                  </td>
                  <td>
                    {item.status === "Paid" ? (
                      <a
                        className="text-link"
                        href={`/api/receipts/${item.id}`}
                      >
                        Download receipt
                      </a>
                    ) : (
                      <button
                        className="btn btn-primary"
                        onClick={() => selectInvoice(item.id)}
                      >
                        Pay now
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted text-xs mt-4">
          Local sample receipts only. These are not official financial records;
          no real money is collected.
        </p>
      </section>
    </section>
  );
}
