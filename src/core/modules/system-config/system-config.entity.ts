import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

import type { SystemConfigType } from './system-config.types';

@Entity('system_config')
export class SystemConfigEntity {
  @PrimaryColumn()
  key: string;

  @Column()
  value: string;

  /** Tipo del valor: string, number, boolean o json. El valor siempre se guarda como texto. */
  @Column({ type: 'varchar', length: 16, default: 'string' })
  type: SystemConfigType;

  @Column({ nullable: true, type: 'varchar' })
  description: string | null;

  @Column({ name: 'updated_by', nullable: true, type: 'varchar' })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
