import { getI18n, pageTitle } from "@/lib/i18n/server";
import { ArrowLeftRight } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const generateMetadata = pageTitle("transactions.transactionsPageTitle");

export default async function TransactionsPage() {
  const { t } = await getI18n();
  return (
    <ModuleUnavailable
      info={{
        title: t("common.transactions"),
        icon: ArrowLeftRight,
        summary: t("transactions.paymentHistoryForPurchaseOrders"),
        milestone: t("transactions.milestonesM3OffChainAndM5"),
        capabilities: [
          t("transactions.transactionTableIdRelatedOrderType"),
          t("transactions.statusPendingConfirmedCompletedFailedRefunded"),
          t("transactions.transactionDetailsWithATimeline"),
          t("transactions.transactionHashAndExplorerLinkWhen"),
        ],
        principles: [
          t("transactions.aSubmittedTransactionIsNotA"),
          t("transactions.aTransactionHashThatDoesNot"),
          t("transactions.eachCurrencyAndTestUsdcAre"),
        ],
      }}
    />
  );
}
