import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { AMOUNT_SOURCES } from '../entities/biller-service.entity';
import { CATEGORIES, INTEGRATION_TYPES } from '../entities/biller.entity';
import { AMOUNT } from '../../wallet/dto/top-up.dto';

export class InputFieldDto {
  @ApiProperty({ example: 'Meter number' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: 'text' })
  @IsString()
  type!: string;

  @ApiProperty()
  @IsBoolean()
  required!: boolean;

  @ApiProperty({ example: '^\\d{11}$', description: 'A regular expression' })
  @IsString()
  validationRule!: string;
}

export class ServiceDto {
  @ApiProperty({ example: 'Electricity bill' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: '5.00' })
  @Matches(AMOUNT)
  minAmount!: string;

  @ApiProperty({ example: '10000.00' })
  @Matches(AMOUNT)
  maxAmount!: string;

  @ApiProperty()
  @IsBoolean()
  allowsPartialPayment!: boolean;

  @ApiProperty({ enum: AMOUNT_SOURCES })
  @IsIn(AMOUNT_SOURCES)
  amountSource!: (typeof AMOUNT_SOURCES)[number];

  @ApiProperty({ type: [InputFieldDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InputFieldDto)
  inputFields!: InputFieldDto[];
}

export class BillerDto {
  @ApiProperty({ example: 'ElectroCo' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ enum: CATEGORIES })
  @IsIn(CATEGORIES)
  category!: (typeof CATEGORIES)[number];

  @ApiProperty({ enum: INTEGRATION_TYPES })
  @IsIn(INTEGRATION_TYPES)
  integrationType!: (typeof INTEGRATION_TYPES)[number];

  @ApiProperty({ type: [ServiceDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ServiceDto)
  services!: ServiceDto[];
}

export class EditServiceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() name?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(AMOUNT) minAmount?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(AMOUNT) maxAmount?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowsPartialPayment?: boolean;

  @ApiProperty({ example: 'new contract' })
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class ReasonDto {
  @ApiProperty({ example: 'maintenance' })
  @IsString()
  @IsNotEmpty()
  reason!: string;
}
