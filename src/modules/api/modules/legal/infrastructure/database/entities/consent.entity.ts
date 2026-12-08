import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

import type { AppEnvironment, ConsentMoment, ConsentType } from '../../../consents.constants';
import type { Consent } from '../../../domain/consent';

/**
 * Sin llave foránea a `users` a propósito: borrar la cuenta NO borra estas filas. Qué evidencia se conserva
 * y por cuánto tiempo lo decide el abogado.
 */
@Entity('consents')
export class ConsentEntity implements Consent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'consent_type', type: 'varchar', length: 40 })
  consentType: ConsentType;

  @Column({ type: 'varchar', length: 20 })
  version: string;

  @Column({ type: 'varchar', length: 20 })
  moment: ConsentMoment;

  @Column({ name: 'accepted_at', type: 'timestamptz', default: () => 'now()' })
  acceptedAt: Date;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 255, nullable: true })
  userAgent: string | null;

  @Column({ type: 'varchar', length: 12, nullable: true })
  environment: AppEnvironment | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
