import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { SystemConfigEntity } from './system-config.entity';
import { SystemConfigService } from './system-config.service';
import { SystemConfigHistoryEntity } from './system-config-history.entity';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([SystemConfigEntity, SystemConfigHistoryEntity])],
  providers: [SystemConfigService],
  exports: [SystemConfigService],
})
export class SystemConfigModule {}
