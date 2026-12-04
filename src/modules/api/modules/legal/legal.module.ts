import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { LoggerProviderService } from '@/core/providers';

import { ConsentService } from './application/services/consent.service';
import { SignupConsentsService } from './application/services/signup-consents.service';
import { LegalController } from './infrastructure/controller/legal.controller';
import { ConsentEntity } from './infrastructure/database/entities/consent.entity';
import { UserConsentEntity } from './infrastructure/database/entities/user-consent.entity';
import { ConsentRepositoryImpl } from './infrastructure/repositories/consent.repository.impl';
import { UserConsentRepositoryImpl } from './infrastructure/repositories/user-consent.repository.impl';

@Module({
  imports: [TypeOrmModule.forFeature([UserConsentEntity, ConsentEntity])],
  controllers: [LegalController],
  providers: [
    ConsentService,
    SignupConsentsService,
    LoggerProviderService,
    { provide: 'UserConsentRepository', useClass: UserConsentRepositoryImpl },
    { provide: 'ConsentRepository', useClass: ConsentRepositoryImpl },
  ],
  exports: [ConsentService, SignupConsentsService],
})
export class LegalModule {}
