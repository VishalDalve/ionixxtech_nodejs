import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { IsRfc3339 } from '../../common/validation/request-validators';
import { ORDER_SIDES, OrderSide } from '../../splitting/types';

/** Query string of `GET /v1/orders`. Query values arrive as text, so numbers need `@Type`. */
export class ListOrdersQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @ApiPropertyOptional({ enum: ORDER_SIDES })
  @IsOptional()
  @IsIn(ORDER_SIDES)
  type?: OrderSide;

  @ApiPropertyOptional({
    example: '2026-12-01T00:00:00Z',
    description: 'Inclusive lower bound (RFC 3339 with Z or offset).',
  })
  @IsOptional()
  @IsRfc3339()
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31T00:00:00Z',
    description: 'Exclusive upper bound (RFC 3339 with Z or offset).',
  })
  @IsOptional()
  @IsRfc3339()
  to?: string;
}
