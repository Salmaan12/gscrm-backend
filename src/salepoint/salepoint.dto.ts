import { IsBoolean, IsDateString, IsEmail, IsNotEmpty, IsNumber, IsOptional, IsString, MinLength } from 'class-validator';
import { Exclude, Expose, plainToClass } from 'class-transformer';

export class CreateSalePoint {

    @IsNotEmpty()
    referenceNo!: string;

    @IsNotEmpty()
    customerId!: number;

    @IsNotEmpty()
    productId!: number;

    @IsOptional()
    productBrandId!: number;

    @IsOptional()
    productBrandSkuId!: number;

    @IsNotEmpty()
    transactionCategory!: string;

    @IsOptional()
    report!: string;

    @IsOptional()
    weight!: string;

    @IsOptional()
    pureWeight!: string;

    @IsOptional()
    qty!: string;

    @IsOptional()
    amount!: string;

    @IsNotEmpty()
    difference!: string;

    @IsNotEmpty()
    differenceTotal!: string;

    @IsNotEmpty()
    making!: string;

    @IsNotEmpty()
    makingTotal!: string;

    @IsNotEmpty()
    refining!: string;

    @IsNotEmpty()
    refiningTotal!: string;

    @IsOptional()
    karat!: string;

    @IsNotEmpty()
    rate!: string;

    @IsNotEmpty()
    status!: string;

    @IsNotEmpty()
    recordcreated_at!: Date;

    @IsOptional()
    productType!: string;
    
    @IsOptional()
    descriptionNote!: string;

    @IsOptional()
    recordedBy!: string;

    @IsOptional()
    customerRepresentative!: string;

    @IsOptional()
    isSilver!: boolean;

}

export class SalePointDto {

    @IsDateString() 
    @IsOptional()
    startDate!: string;

    @IsDateString() 
    @IsOptional()
    endDate!: string;

    customerId!: number;

    referenceNo!: number;

}

export class DailyReportSubmitDto {

    @IsNotEmpty()
    @IsDateString() 
    dailyreportDate!: string;

}

export class SalePointDtoForCustomerProductAndDates {

    @IsDateString() 
    @IsOptional()
    startDate!: string;

    @IsDateString() 
    @IsOptional()
    endDate!: string;

    @IsNumber()
    @IsOptional()
    customerId!: number;

    @IsNumber()
    @IsOptional()
    productId!: number;

}