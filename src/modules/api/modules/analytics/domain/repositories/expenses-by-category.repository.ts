/** Gasto real agregado de una categoría (y, si es subcategoría, de su padre) dentro de un presupuesto. */
export interface ExpenseCategoryAggregate {
  /** null: gastos sin categoría */
  categoryId: string | null;
  categoryName: string | null;
  parentId: string | null;
  parentName: string | null;
  /** Bucket de la categoría o, si no lo tiene, el de su padre */
  bucket: string | null;
  /** Suma exacta calculada en SQL, en texto para no perder precisión */
  total: string;
  count: number;
}

export interface ExpensesByCategoryFilters {
  /** Fechas ISO (YYYY-MM-DD) inclusivas */
  dateFrom?: string;
  dateTo?: string;
}

export interface ExpensesByCategoryRepository {
  aggregate(
    budgetId: string,
    filters: ExpensesByCategoryFilters,
  ): Promise<ExpenseCategoryAggregate[]>;
}
