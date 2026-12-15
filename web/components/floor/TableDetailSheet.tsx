"use client";

import { Sheet } from "@/components/ui";
import { TableInspectorPanel } from "./TableInspectorPanel";
import type { FloorTable } from "./types";

type Props = {
  table: FloorTable | null;
  allTables: FloorTable[];
  currency: string;
  restaurantName?: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNewOrderForTable: (tableId: string) => void;
};

export function TableDetailSheet({
  table,
  allTables,
  currency,
  restaurantName,
  onClose,
  onRefresh,
  onNewOrderForTable,
}: Props) {
  return (
    <Sheet open={Boolean(table)} onClose={onClose} title={table?.table.label || "Table"}>
      <TableInspectorPanel
        table={table}
        allTables={allTables}
        currency={currency}
        restaurantName={restaurantName}
        compact
        onRefresh={onRefresh}
        onMerged={onClose}
        onNewOrderForTable={(tid) => {
          onClose();
          onNewOrderForTable(tid);
        }}
      />
    </Sheet>
  );
}
