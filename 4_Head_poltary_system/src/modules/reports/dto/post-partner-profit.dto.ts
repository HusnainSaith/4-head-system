import { IsDateString, IsString, Matches } from 'class-validator';
export class PostPartnerProfitDto {
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate: string;
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate: string;
  @IsString() @Matches(/^-?\d+(\.\d{1,2})?$/) expectedNetProfit: string;
}
