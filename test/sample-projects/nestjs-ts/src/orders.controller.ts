import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';

@Controller('orders/v1/orders')
export class OrdersController {
  @Get()
  list(@Query('status') status?: string, @Query('limit') limit?: number) {
    return [];
  }

  @Get(':orderId')
  findOne(@Param('orderId') orderId: string) {
    return {};
  }

  @Post()
  create(@Body() body: CreateOrderDto) {
    return {};
  }

  @Put(':orderId')
  update(@Param('orderId') orderId: string, @Body() body: CreateOrderDto) {
    return {};
  }

  @Delete(':orderId')
  remove(@Param('orderId') orderId: string) {
    return {};
  }
}

export class CreateOrderDto {
  customerId: string;
  total: number;
}
