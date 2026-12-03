import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';

import {
  ExpenseCategoryAggregate,
  ExpensesByCategoryFilters,
  ExpensesByCategoryRepository,
} from '../../domain/repositories/expenses-by-category.repository';

interface AggregateRow {
  categoryId: string | null;
  categoryName: string | null;
  parentId: string | null;
  parentName: string | null;
  bucket: string | null;
  total: string;
  count: string;
}

@Injectable()
export class ExpensesByCategoryRepositoryImpl implements ExpensesByCategoryRepository {
  constructor(
    @InjectRepository(TransactionEntity)
    private readonly transactionRepository: Repository<TransactionEntity>,
  ) {}

  async aggregate(
    budgetId: string,
    filters: ExpensesByCategoryFilters,
  ): Promise<ExpenseCategoryAggregate[]> {
    const query = this.transactionRepository
      .createQueryBuilder('t')
      .leftJoin('categories', 'c', 'c.id = t.category_id')
      .leftJoin('categories', 'p', 'p.id = c.parent_id')
      .select('c.id', 'categoryId')
      .addSelect('c.name', 'categoryName')
      .addSelect('p.id', 'parentId')
      .addSelect('p.name', 'parentName')
      .addSelect('COALESCE(c.bucket, p.bucket)', 'bucket')
      .addSelect('COALESCE(SUM(t.amount), 0)::text', 'total')
      .addSelect('COUNT(t.id)', 'count')
      .where('t.budget_id = :budgetId', { budgetId })
      .andWhere("t.type = 'expense'")
      .andWhere('t.nulled_at IS NULL');

    if (filters.dateFrom) {
      query.andWhere('t.transaction_date >= :dateFrom', { dateFrom: filters.dateFrom });
    }
    if (filters.dateTo) {
      query.andWhere('t.transaction_date <= :dateTo', { dateTo: filters.dateTo });
    }

    const rows = await query
      .groupBy('c.id')
      .addGroupBy('c.name')
      .addGroupBy('p.id')
      .addGroupBy('p.name')
      .addGroupBy('COALESCE(c.bucket, p.bucket)')
      .getRawMany<AggregateRow>();

    return rows.map((row) => ({
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      parentId: row.parentId,
      parentName: row.parentName,
      bucket: row.bucket,
      total: row.total,
      count: Number(row.count),
    }));
  }
}
