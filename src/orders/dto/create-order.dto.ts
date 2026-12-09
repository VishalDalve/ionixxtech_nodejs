import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IsDecimalInput } from '../../common/validation/request-validators';
import { ORDER_SIDES, OrderSide } from '../../splitting/types';

/** Trims and upper-cases a ticker so `aapl` and `AAPL` are the same stock. */
const normalizeSymbol = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/**
 * One stock in the model portfolio.
 * DTO classes describe the request SHAPE; the global ValidationPipe enforces the decorators.
 * Business rules (weights sum to 100, duplicates, precision) live in the domain layer.
 */
export class HoldingDto {
  @ApiProperty({
    example: 'AAPL',
    description: 'Ticker, 1-10 chars of A-Z, 0-9, dot or hyphen (e.g. BRK.B).',
  })
  @Transform(normalizeSymbol)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9.-]{0,9}$/, {
    message: 'symbol must be 1-10 chars: A-Z, 0-9, "." or "-", starting with a letter',
  })
  symbol!: string;

  @ApiProperty({
    example: '60',
    description: 'Percentage of the portfolio (60 means 60%). All weights must sum to 100.',
  })
  @IsDecimalInput()
  weight!: string | number;

  @ApiPropertyOptional({
    example: '250.10',
    description: 'Optional market price. Overrides every other price source.',
  })
  @IsOptional()
  @IsDecimalInput()
  price?: string | number;
}

/** The model portfolio: an optional label plus its holdings. */
export class ModelPortfolioDto {
  @ApiPropertyOptional({
    example: 'growth-60-40',
    description: 'Optional partner label for the portfolio.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[\w.\- ]+$/, { message: 'id may contain letters, digits, space, "_", "." and "-"' })
  id?: string;

  @ApiProperty({ type: () => [HoldingDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500) // hard parse-time cap; the configurable MAX_HOLDINGS is enforced in the domain
  @ValidateNested({ each: true })
  @Type(() => HoldingDto)
  holdings!: HoldingDto[];
}

/** Body of `POST /v1/orders`. */
export class CreateOrderDto {
  @ApiProperty({ enum: ORDER_SIDES, example: 'BUY' })
  @IsIn(ORDER_SIDES)
  type!: OrderSide;

  @ApiProperty({
    example: '100.00',
    description: 'Total amount to buy or sell (string recommended, number accepted).',
  })
  @IsDecimalInput()
  amount!: string | number;

  @ApiProperty({ enum: ['USD'], example: 'USD' })
  @IsIn(['USD'])
  currency!: 'USD';

  @ApiProperty({ type: () => ModelPortfolioDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => ModelPortfolioDto)
  modelPortfolio!: ModelPortfolioDto;
}
