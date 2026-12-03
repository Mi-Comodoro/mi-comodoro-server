import { NotFoundException } from '@nestjs/common';

import { ExpenseCategoryAggregate } from '../../domain/repositories/expenses-by-category.repository';
import { ExpensesByCategoryService } from '../expenses-by-category.service';

const BUDGET = 'b-1';
const logger = {
  info: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  log: jest.fn(),
  debug: jest.fn(),
};
const budgetRepo = { findById: jest.fn() };
const repo = { aggregate: jest.fn() };

const row = (over: Partial<ExpenseCategoryAggregate>): ExpenseCategoryAggregate => ({
  categoryId: 'c',
  categoryName: 'Cat',
  parentId: null,
  parentName: null,
  bucket: 'needs',
  total: '0.00',
  count: 1,
  ...over,
});

describe('ExpensesByCategoryService', () => {
  let service: ExpensesByCategoryService;

  beforeEach(() => {
    jest.clearAllMocks();
    budgetRepo.findById.mockResolvedValue({ id: BUDGET, ownerId: 'u-1' });
    service = new ExpensesByCategoryService(logger as never, budgetRepo as never, repo as never);
  });

  it('builds bucket > parent > subcategory with totals, percentages and counts', async () => {
    repo.aggregate.mockResolvedValue([
      row({
        categoryId: 's1',
        categoryName: 'Mercado',
        parentId: 'p1',
        parentName: 'Hogar',
        total: '300.00',
        count: 2,
      }),
      row({
        categoryId: 's2',
        categoryName: 'Luz',
        parentId: 'p1',
        parentName: 'Hogar',
        total: '100.00',
        count: 1,
      }),
      row({ categoryId: 'p2', categoryName: 'Transporte', total: '100.00', count: 1 }),
      row({
        categoryId: 's3',
        categoryName: 'Cine',
        parentId: 'p3',
        parentName: 'Ocio',
        bucket: 'wants',
        total: '500.00',
        count: 3,
      }),
    ]);

    const result = await service.getExpensesByCategory('u-1', { budgetId: BUDGET });

    expect(result.total).toBe(1000);
    expect(result.count).toBe(7);
    expect(result.buckets.map((b) => b.bucket)).toEqual(['needs', 'wants']);
    const needs = result.buckets[0];
    expect(needs).toMatchObject({ total: 500, percentage: 50, count: 4 });
    expect(needs.categories[0]).toMatchObject({
      categoryId: 'p1',
      name: 'Hogar',
      total: 400,
      percentage: 40,
      count: 3,
    });
    expect(needs.categories[0].subcategories.map((s) => s.name)).toEqual(['Mercado', 'Luz']);
    expect(needs.categories[0].subcategories[0]).toMatchObject({
      total: 300,
      percentage: 30,
      count: 2,
    });
    expect(needs.categories[1]).toMatchObject({ name: 'Transporte', subcategories: [] });
    expect(result.buckets[1].categories[0].subcategories[0].name).toBe('Cine');
    expect(result.uncategorized).toBeNull();
  });

  it('returns zeros for a budget without expenses', async () => {
    repo.aggregate.mockResolvedValue([]);
    const result = await service.getExpensesByCategory('u-1', { budgetId: BUDGET });
    expect(result).toEqual({
      budgetId: BUDGET,
      year: null,
      month: null,
      total: 0,
      count: 0,
      buckets: [],
      uncategorized: null,
    });
  });

  it('reports uncategorized expenses and counts them in the total', async () => {
    repo.aggregate.mockResolvedValue([
      row({ categoryId: null, categoryName: null, bucket: null, total: '250.00', count: 2 }),
      row({ categoryId: 'c1', total: '750.00' }),
    ]);
    const result = await service.getExpensesByCategory('u-1', { budgetId: BUDGET });
    expect(result.total).toBe(1000);
    expect(result.uncategorized).toEqual({ total: 250, percentage: 25, count: 2 });
    expect(result.buckets).toHaveLength(1);
  });

  it('groups categories without bucket under other', async () => {
    repo.aggregate.mockResolvedValue([row({ bucket: null, total: '10.00' })]);
    const result = await service.getExpensesByCategory('u-1', { budgetId: BUDGET });
    expect(result.buckets[0].bucket).toBe('other');
  });

  it('rounds percentages to 2 decimals', async () => {
    repo.aggregate.mockResolvedValue([
      row({ categoryId: 'a', total: '100.00' }),
      row({ categoryId: 'b', total: '100.00' }),
      row({ categoryId: 'c', total: '100.00' }),
    ]);
    const result = await service.getExpensesByCategory('u-1', { budgetId: BUDGET });
    expect(result.buckets[0].categories.map((c) => c.percentage)).toEqual([33.33, 33.33, 33.33]);
    expect(result.buckets[0].percentage).toBe(100);
  });

  it('passes the date range for a month and for a whole year', async () => {
    repo.aggregate.mockResolvedValue([]);
    await service.getExpensesByCategory('u-1', { budgetId: BUDGET, year: 2024, month: 2 });
    expect(repo.aggregate).toHaveBeenLastCalledWith(BUDGET, {
      dateFrom: '2024-02-01',
      dateTo: '2024-02-29',
    });
    await service.getExpensesByCategory('u-1', { budgetId: BUDGET, year: 2026 });
    expect(repo.aggregate).toHaveBeenLastCalledWith(BUDGET, {
      dateFrom: '2026-01-01',
      dateTo: '2026-12-31',
    });
    await service.getExpensesByCategory('u-1', { budgetId: BUDGET });
    expect(repo.aggregate).toHaveBeenLastCalledWith(BUDGET, {});
  });

  it('answers 404 for a budget of another user', async () => {
    budgetRepo.findById.mockResolvedValue({ id: BUDGET, ownerId: 'otro' });
    await expect(service.getExpensesByCategory('u-1', { budgetId: BUDGET })).rejects.toThrow(
      new NotFoundException('Presupuesto no encontrado.'),
    );
    expect(repo.aggregate).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing budget', async () => {
    budgetRepo.findById.mockResolvedValue(null);
    await expect(service.getExpensesByCategory('u-1', { budgetId: BUDGET })).rejects.toThrow(
      NotFoundException,
    );
  });
});
