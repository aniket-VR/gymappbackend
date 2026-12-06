import type { ExpenseKind } from '../../generated/prisma/client.js';

/**
 * Categories every new gym starts with. Keep in step with the INSERT in the Phase 9 migration
 * (prisma/migrations/20261213000000_expenses), which gave existing gyms the same list.
 */
export const DEFAULT_EXPENSE_CATEGORIES: readonly {
  name: string;
  systemKey: Exclude<ExpenseKind, 'GENERAL'> | null;
  sortOrder: number;
}[] = [
  { name: 'Rent', systemKey: null, sortOrder: 10 },
  { name: 'Electricity', systemKey: null, sortOrder: 20 },
  { name: 'Equipment', systemKey: null, sortOrder: 30 },
  { name: 'Maintenance', systemKey: null, sortOrder: 40 },
  { name: 'Marketing', systemKey: null, sortOrder: 50 },
  { name: 'Supplies', systemKey: null, sortOrder: 60 },
  { name: 'Salaries', systemKey: 'SALARY', sortOrder: 70 },
  { name: 'Trainer commission', systemKey: 'PT_COMMISSION', sortOrder: 80 },
  { name: 'Other', systemKey: null, sortOrder: 90 },
];
