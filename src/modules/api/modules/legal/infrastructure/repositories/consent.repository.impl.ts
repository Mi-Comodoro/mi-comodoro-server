import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';

import type { Consent, NewConsent } from '../../domain/consent';
import type { ConsentRepository } from '../../domain/repositories/consent.repository';
import { ConsentEntity } from '../database/entities/consent.entity';

const toDomain = (entity: ConsentEntity): Consent => ({
  id: entity.id,
  userId: entity.userId,
  consentType: entity.consentType,
  version: entity.version,
  moment: entity.moment,
  acceptedAt: entity.acceptedAt,
  ip: entity.ip,
  userAgent: entity.userAgent,
  environment: entity.environment,
});

@Injectable()
export class ConsentRepositoryImpl implements ConsentRepository {
  constructor(
    @InjectRepository(ConsentEntity)
    private readonly repository: Repository<ConsentEntity>,
  ) {}

  async saveMany(data: NewConsent[], manager?: EntityManager): Promise<Consent[]> {
    const repository = manager ? manager.getRepository(ConsentEntity) : this.repository;
    // accepted_at no se envía: lo pone la base de datos (now()), nunca el cliente
    const saved = await repository.save(data.map((row) => repository.create(row)));
    const rows = await repository.find({ where: { id: In(saved.map((row) => row.id)) } });
    return rows.map(toDomain);
  }
}
