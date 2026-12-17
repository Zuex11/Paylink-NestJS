import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from 'class-validator';

/** Egyptian mobile numbers: 01 followed by 9 digits (fake data only). */
const PHONE = /^01\d{9}$/;

export class RegisterDto {
  @ApiProperty({ example: '01012345678' })
  @Matches(PHONE, { message: 'phoneNumber must be 01 followed by 9 digits' })
  phoneNumber!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiPropertyOptional({ example: 'sara@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;
}

export class VerifyOtpDto {
  @ApiProperty({ example: '01012345678' })
  @Matches(PHONE)
  phoneNumber!: string;

  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp!: string;
}

export class SignInDto {
  @ApiProperty({ example: '01012345678' })
  @IsString()
  phoneNumber!: string;

  @ApiProperty()
  @IsString()
  password!: string;
}

export class VerificationRequestDto {
  @ApiProperty({
    example: '29001010101010',
    description: 'Simulated, never a real ID',
  })
  @Matches(/^\d{14}$/, { message: 'simulatedIdNumber must be 14 digits' })
  simulatedIdNumber!: string;
}

export class RejectDto {
  @ApiProperty({ example: 'ID unreadable' })
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

/** The reason is checked by the service, so a missing one gets REASON_REQUIRED. */
export class OptionalReasonDto {
  @ApiPropertyOptional({ example: 'Reported stolen phone' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export { PHONE };
