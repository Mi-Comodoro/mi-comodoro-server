import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type SystemConfigChangeType = 'created' | 'updated' | 'deleted';

/** Historial append-only: solo se inserta. Sobrevive al borrado de la clave. */
@Entity('system_config_history')
@Index('idx_system_config_history_key', ['key', 'changedAt'])
export class SystemConfigHistoryEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  key: string;

  @Column({ name: 'change_type', type: 'varchar', length: 16 })
  changeType: SystemConfigChangeType;

  @Column({ name: 'old_value', type: 'text', nullable: true })
  oldValue: string | null;

  @Column({ name: 'new_value', type: 'text', nullable: true })
  newValue: string | null;

  @Column({ name: 'old_type', type: 'varchar', length: 16, nullable: true })
  oldType: string | null;

  @Column({ name: 'new_type', type: 'varchar', length: 16, nullable: true })
  newType: string | null;

  @Column({ name: 'changed_by', type: 'varchar', nullable: true })
  changedBy: string | null;

  @CreateDateColumn({ name: 'changed_at', type: 'timestamptz' })
  changedAt: Date;
}
