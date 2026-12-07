import { Global, Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import pg, { Pool } from 'pg';
import { TENANT_DB, TenantDb } from './tenant-db';

// Parse DATE (oid 1082) as the raw 'YYYY-MM-DD' string instead of a local-timezone Date:
// calendar dates must round-trip exactly (spec §5).
pg.types.setTypeParser(1082, (v: string) => v);

export const PG_POOL = 'PG_POOL';
export const APP_PG_POOL = 'APP_PG_POOL';
export const CLOCK = 'CLOCK';

@Injectable()
class DatabasePoolShutdown implements OnModuleDestroy {
  constructor(
    @Inject(PG_POOL) private readonly adminPool: Pool,
    @Inject(APP_PG_POOL) private readonly appPool: Pool
  ) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.adminPool.end(), this.appPool.end()]);
  }
}

@Global()
@Module({
  providers: [
    DatabasePoolShutdown,
    { provide: PG_POOL, useFactory: () => new Pool({ connectionString: process.env.DATABASE_URL }) },
    {
      provide: APP_PG_POOL,
      useFactory: () => new Pool({ connectionString: process.env.DATABASE_APP_URL ?? process.env.DATABASE_URL })
    },
    { provide: TENANT_DB, useFactory: (a: Pool, b: Pool) => new TenantDb(a, b), inject: [PG_POOL, APP_PG_POOL] },
    // Injectable clock: production = wall clock; tests pin TEST_FIXED_NOW for determinism.
    {
      provide: CLOCK,
      useFactory: () => {
        const fixed = process.env.TEST_FIXED_NOW;
        return (): Date => (fixed ? new Date(fixed) : new Date());
      }
    }
  ],
  exports: [PG_POOL, APP_PG_POOL, TENANT_DB, CLOCK]
})
export class DbModule {}
