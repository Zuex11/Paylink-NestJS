import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsUUID, Matches } from 'class-validator';
import { PHONE } from '../../accounts/dto/accounts.dto';
import { AMOUNT } from '../../wallet/dto/top-up.dto';

export class InquiryDto {
  @ApiProperty()
  @IsUUID()
  billerServiceId!: string;

  @ApiProperty({ example: { meter: '12345678901' } })
  @IsObject()
  inputValues!: Record<string, string>;

  @ApiPropertyOptional({
    example: '100.00',
    description: 'Only for services without a bill (B4)',
  })
  @IsOptional()
  @Matches(AMOUNT)
  amount?: string;
}

export class PayDto {
  @ApiProperty()
  @IsUUID()
  billerServiceId!: string;

  @ApiProperty({ example: { meter: '12345678901' } })
  @IsObject()
  inputValues!: Record<string, string>;

  @ApiProperty({ example: '350.00' })
  @Matches(AMOUNT)
  amount!: string;

  @ApiPropertyOptional({
    example: '350.00',
    description: 'The bill amount the inquiry showed (US-23)',
  })
  @IsOptional()
  @Matches(AMOUNT)
  billAmount?: string;

  @ApiPropertyOptional({
    example: '01012345678',
    description: 'Agents only: the customer paid for (US-40)',
  })
  @IsOptional()
  @Matches(PHONE)
  customerPhone?: string;
}
