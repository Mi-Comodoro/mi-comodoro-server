import { InitialSchema20260610000000 } from './migrations/20260610000000-InitialSchema';
import { SeedCategories20260610000001 } from './migrations/20260610000001-SeedCategories';
import { SeedPlans20260610000002 } from './migrations/20260610000002-SeedPlans';
import { AddCustomBucketsToBudget20260610000003 } from './migrations/20260610000003-AddCustomBucketsToBudget';
import { AddCustomBucketIdToPlannedExpense20260610000004 } from './migrations/20260610000004-AddCustomBucketIdToPlannedExpense';
import { AddTimezoneToUsers20260610000005 } from './migrations/20260610000005-AddTimezoneToUsers';
import { AddUserConsents20260610000006 } from './migrations/20260610000006-AddUserConsents';
import { AddAccountDeletion20260610000007 } from './migrations/20260610000007-AddAccountDeletion';
import { AddBetaAccessRequests20260610000008 } from './migrations/20260610000008-AddBetaAccessRequests';
import { SeedBetaAccessConfig20260610000009 } from './migrations/20260610000009-SeedBetaAccessConfig';
import { HealthScoreMoneyColumns20260610000010 } from './migrations/20260610000010-HealthScoreMoneyColumns';
import { HealthScoreDebtInputs20260610000011 } from './migrations/20260610000011-HealthScoreDebtInputs';
import { BudgetSavingsPause20260610000012 } from './migrations/20260610000012-BudgetSavingsPause';
import { SystemConfigTypesAndHistory20260610000013 } from './migrations/20260610000013-SystemConfigTypesAndHistory';
import { AddBetaInviteEmailStatus20260610000014 } from './migrations/20260610000014-AddBetaInviteEmailStatus';
import { ShortenPendingAccountDeletions20260610000015 } from './migrations/20260610000015-ShortenPendingAccountDeletions';
import { CreateConsents20260610000016 } from './migrations/20260610000016-CreateConsents';
import { AddConsentsEnvironment20260610000017 } from './migrations/20260610000017-AddConsentsEnvironment';
import { AddTransactionsCarriedFromBudget20260610000018 } from './migrations/20260610000018-AddTransactionsCarriedFromBudget';

/**
 * Migraciones que la aplicación aplica al arrancar (cuando migrationsRun está activo).
 * Una migración nueva debe agregarse aquí: migrations.registry.spec.ts falla si algún archivo de
 * src/database/migrations no está registrado (antes AddTimezoneToUsers se había quedado fuera).
 */
export const MIGRATIONS = [
  InitialSchema20260610000000,
  SeedCategories20260610000001,
  SeedPlans20260610000002,
  AddCustomBucketsToBudget20260610000003,
  AddCustomBucketIdToPlannedExpense20260610000004,
  AddTimezoneToUsers20260610000005,
  AddUserConsents20260610000006,
  AddAccountDeletion20260610000007,
  AddBetaAccessRequests20260610000008,
  SeedBetaAccessConfig20260610000009,
  HealthScoreMoneyColumns20260610000010,
  HealthScoreDebtInputs20260610000011,
  BudgetSavingsPause20260610000012,
  SystemConfigTypesAndHistory20260610000013,
  AddBetaInviteEmailStatus20260610000014,
  ShortenPendingAccountDeletions20260610000015,
  CreateConsents20260610000016,
  AddConsentsEnvironment20260610000017,
  AddTransactionsCarriedFromBudget20260610000018,
];
