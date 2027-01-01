import { Controller, Get } from '@nestjs/common';

@Controller('orders/v1/health')
export class HealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}
