import { FinancialHealthScore } from '../financial-health-score';

export interface FinancialHealthScoreRepository {
  insert(score: Omit<FinancialHealthScore, 'id' | 'calculatedAt'>): Promise<FinancialHealthScore>;
  findRecentByUserId(userId: string): Promise<FinancialHealthScore | null>;
  /** Vence la caché del usuario sin borrar filas: retrocede la fecha de las de la última hora */
  expireRecentByUserId(userId: string): Promise<void>;
}
