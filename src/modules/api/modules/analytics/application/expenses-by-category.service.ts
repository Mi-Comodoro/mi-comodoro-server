import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { roundMoney } from '@/common/helpers/money.helpers';
import { LoggerProviderService } from '@/core/providers';

import { BudgetRepository } from '../../budgets/domain/repositories/budget.repository';
import {
  ExpenseCategoryAggregate,
  ExpensesByCategoryRepository,
} from '../domain/repositories/expenses-by-category.repository';
import { ExpensesByCategoryDto, ExpensesByCategoryQueryDto } from './dto/expenses-by-category.dto';

type Bucket = ExpensesByCategoryDto['buckets'][number];
type ParentNode = Bucket['categories'][number];
type Sub = ParentNode['subcategories'][number];

const BUCKET_ORDER: Bucket['bucket'][] = ['needs', 'wants', 'other'];

const pad = (n: number) => String(n).padStart(2, '0');

@Injectable()
export class ExpensesByCategoryService {
  private readonly context = ExpensesByCategoryService.name;

  constructor(
    private readonly logger: LoggerProviderService,
    @Inject('BudgetRepository')
    private readonly budgetRepository: BudgetRepository,
    @Inject('ExpensesByCategoryRepository')
    private readonly repository: ExpensesByCategoryRepository,
  ) {}

  async getExpensesByCategory(
    userId: string,
    query: ExpensesByCategoryQueryDto,
  ): Promise<ExpensesByCategoryDto> {
    const { budgetId, year, month } = query;
    const budget = await this.budgetRepository.findById(budgetId);
    // Lo ajeno responde igual que lo inexistente: no confirma que el identificador exista
    if (!budget || budget.ownerId !== userId) {
      throw new NotFoundException('Presupuesto no encontrado.');
    }

    this.logger.info(this.context, `Agrupando gastos por categoría del presupuesto ${budgetId}`);
    const rows = await this.repository.aggregate(budgetId, this.toDateRange(year, month));
    return this.build(budgetId, year ?? null, month ?? null, rows);
  }

  private toDateRange(year?: number, month?: number) {
    if (year === undefined) return {};
    if (month === undefined) return { dateFrom: `${year}-01-01`, dateTo: `${year}-12-31` };
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      dateFrom: `${year}-${pad(month)}-01`,
      dateTo: `${year}-${pad(month)}-${pad(lastDay)}`,
    };
  }

  private build(
    budgetId: string,
    year: number | null,
    month: number | null,
    rows: ExpenseCategoryAggregate[],
  ): ExpensesByCategoryDto {
    // Se suma en centavos enteros para que ni los totales ni los conteos acumulen error de coma flotante
    const toCents = (value: string) => Math.round(Number(value) * 100);
    const grandCents = rows.reduce((sum, r) => sum + toCents(r.total), 0);
    const grandCount = rows.reduce((sum, r) => sum + r.count, 0);
    const pct = (cents: number) => (grandCents > 0 ? roundMoney((cents / grandCents) * 100) : 0);
    const node = (cents: number, count: number) => ({
      total: roundMoney(cents / 100),
      percentage: pct(cents),
      count,
    });

    const buckets = new Map<
      Bucket['bucket'],
      {
        cents: number;
        count: number;
        parents: Map<
          string,
          {
            cents: number;
            count: number;
            name: string;
            subs: Map<string, { cents: number; count: number; name: string }>;
          }
        >;
      }
    >();
    const uncategorized = { cents: 0, count: 0, any: false };

    for (const row of rows) {
      const cents = toCents(row.total);
      if (!row.categoryId) {
        uncategorized.cents += cents;
        uncategorized.count += row.count;
        uncategorized.any = true;
        continue;
      }
      const key: Bucket['bucket'] =
        row.bucket === 'needs' || row.bucket === 'wants' ? row.bucket : 'other';
      const bucket = buckets.get(key) ?? { cents: 0, count: 0, parents: new Map() };
      bucket.cents += cents;
      bucket.count += row.count;

      // Una categoría sin padre es su propio nodo de nivel 2; una subcategoría cuelga de su padre
      const parentId = row.parentId ?? row.categoryId;
      const parentName = (row.parentId ? row.parentName : row.categoryName) ?? '';
      const parent = bucket.parents.get(parentId) ?? {
        cents: 0,
        count: 0,
        name: parentName,
        subs: new Map(),
      };
      parent.cents += cents;
      parent.count += row.count;
      if (row.parentId) {
        parent.subs.set(row.categoryId, {
          cents,
          count: row.count,
          name: row.categoryName ?? '',
        });
      }
      bucket.parents.set(parentId, parent);
      buckets.set(key, bucket);
    }

    const byTotalDesc = <T extends { total: number }>(a: T, b: T) => b.total - a.total;

    const result: Bucket[] = BUCKET_ORDER.filter((key) => buckets.has(key)).map((key) => {
      const bucket = buckets.get(key)!;
      const categories: ParentNode[] = [...bucket.parents.entries()]
        .map(([categoryId, parent]) => ({
          categoryId,
          name: parent.name,
          ...node(parent.cents, parent.count),
          subcategories: [...parent.subs.entries()]
            .map(
              ([subId, sub]): Sub => ({
                categoryId: subId,
                name: sub.name,
                ...node(sub.cents, sub.count),
              }),
            )
            .sort(byTotalDesc),
        }))
        .sort(byTotalDesc);
      return { bucket: key, ...node(bucket.cents, bucket.count), categories };
    });

    return {
      budgetId,
      year,
      month,
      total: roundMoney(grandCents / 100),
      count: grandCount,
      buckets: result,
      uncategorized: uncategorized.any ? node(uncategorized.cents, uncategorized.count) : null,
    };
  }
}
