import type { EntityManager, UpdateResult } from 'typeorm';

import { User } from './user.entity';
import { UserSearchResult } from './user-search-result';

export interface UserRepository {
  findAll(): Promise<User[]>;
  findDistinctTimezones(): Promise<string[]>;
  findIdsByTimezone(timezone: string): Promise<string[]>;
  /** Con `manager` el insert participa en la transacción del llamador */
  save(user: Omit<User, 'userProfile'>, manager?: EntityManager): Promise<User>;
  findByEmail(email: string): Promise<User | null>;
  findAuthById(id: string): Promise<User | null>;
  findById(id: string): Promise<(Omit<User, 'password'> & { createdAt: Date }) | null>;
  completeOnboarding(userId: string): Promise<UpdateResult>;
  invalidateTokens(userId: string, currentVersion: number): Promise<UpdateResult>;
  updatePassword(id: string, passwordHash: string): Promise<void>;
  findByHandle(handle: string): Promise<User | null>;
  searchByHandle(query: string, excludeUserId: string): Promise<UserSearchResult[]>;
  updateHandle(userId: string, handle: string): Promise<void>;
  updateTimezone(userId: string, timezone: string): Promise<void>;
  findTimezoneById(userId: string): Promise<string | null>;
}
