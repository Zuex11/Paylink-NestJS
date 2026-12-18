import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { PHONE } from '../../accounts/dto/accounts.dto';

/** An amount as a string with up to 2 decimals (never a JSON number). */
export const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

export class CardTopUpDto {
  @ApiProperty({ example: '500.00' })
  @Matches(AMOUNT, { message: 'amount must be a string like "500.00"' })
  amount!: string;

  @ApiProperty({
    example: '4242424242424242',
    description: 'Simulated card; a number ending in 0000 is declined',
  })
  @Matches(/^\d{16}$/, { message: 'cardNumber must be 16 digits' })
  cardNumber!: string;
}

export class CashTopUpDto {
  @ApiProperty({ example: '01012345678' })
  @Matches(PHONE)
  customerPhone!: string;

  @ApiProperty({ example: '300.00' })
  @Matches(AMOUNT, { message: 'amount must be a string like "300.00"' })
  amount!: string;
}
