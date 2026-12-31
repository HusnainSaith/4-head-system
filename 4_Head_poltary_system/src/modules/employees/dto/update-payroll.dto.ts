import {
  IsNumber,
  IsInt,
  Max,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
export class UpdatePayrollDto {
  @IsOptional() @IsInt() @Min(1) @Max(12) periodMonth?: number;
  @IsOptional() @IsInt() @Min(2000) @Max(9999) periodYear?: number;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  baseSalary?: number;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  manualDeduction?: number;
  @IsOptional() @IsString() @MaxLength(255) deductionReason?: string;
}
