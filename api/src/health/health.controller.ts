import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../shared/auth/auth.decorators';
import { HealthService, HealthStatus } from './health.service';

/** Public: Docker and CI call it without signing in. */
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /** 200 when the app and database are up, 503 otherwise. */
  @Get()
  async getHealth(): Promise<HealthStatus> {
    const result = await this.healthService.check();
    if (result.status !== 'ok') {
      throw new ServiceUnavailableException(result);
    }
    return result;
  }
}
