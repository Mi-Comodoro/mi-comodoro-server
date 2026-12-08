import { EntityManager } from 'typeorm';

export interface BudgetCarry {
  /** Saldo que llega del presupuesto inmediatamente anterior, si está cerrado */
  carriedIn: number;
  /** Saldo que este presupuesto, ya cerrado, entregó al siguiente */
  carriedOut: number;
}

// carry_forward_amount es siempre lo que SALE de un cerrado; lo que llega se calcula al consultar.
export const CARRY_SQL = `
  WITH b AS (
    SELECT id, year, CASE LOWER(month) WHEN 'enero' THEN 1 WHEN 'febrero' THEN 2 WHEN 'marzo' THEN 3 WHEN 'abril' THEN 4 WHEN 'mayo' THEN 5 WHEN 'junio' THEN 6 WHEN 'julio' THEN 7 WHEN 'agosto' THEN 8 WHEN 'septiembre' THEN 9 WHEN 'octubre' THEN 10 WHEN 'noviembre' THEN 11 WHEN 'diciembre' THEN 12 ELSE 0 END AS m,
           CASE WHEN status = 'CLOSED' THEN COALESCE(carry_forward_amount, 0) ELSE 0 END AS carried
    FROM budgets
    WHERE nulled_at IS NULL AND finances_id = (SELECT finances_id FROM budgets WHERE id = $1)
  )
  SELECT cur.carried AS carried_out,
         (SELECT p.carried FROM b p WHERE (p.year, p.m) < (cur.year, cur.m)
           ORDER BY p.year DESC, p.m DESC LIMIT 1) AS carried_in
  FROM b cur WHERE cur.id = $1`;

export const getBudgetCarry = async (
  db: Pick<EntityManager, 'query'>,
  budgetId: string,
): Promise<BudgetCarry> => {
  const rows = await db.query<{ carried_in: string | null; carried_out: string | null }[]>(
    CARRY_SQL,
    [budgetId],
  );
  return {
    carriedIn: Number(rows?.[0]?.carried_in ?? 0),
    carriedOut: Number(rows?.[0]?.carried_out ?? 0),
  };
};
