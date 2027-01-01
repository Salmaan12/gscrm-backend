import {
  BadRequestException,
  Body,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Request } from 'express';
import {
  CreateSalePoint,
  DailyReportSubmitDto,
  SalePointDto,
  SalePointDtoForCustomerProductAndDates,
} from './salepoint.dto';
import { ResponseService } from 'src/shared/services/response.service';
import { SalePoint } from 'src/entities/salepoint.entity';
import {
  Between,
  DataSource,
  In,
  IsNull,
  Like,
  Not,
  Repository,
} from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { ExceptionsHandler } from '@nestjs/core/exceptions/exceptions-handler';
import { Expense } from 'src/entities/expense.entity';
import { InventorySnapshot } from 'src/entities/inventorysnapshot.entity';
import { DailyReportSnapshot } from 'src/entities/dailyreportsnapshot.entity';
import { Product } from 'src/entities/product.entity';
import { CustomerBalance } from 'src/entities/customerbalance.entity';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ProductBrandSku } from 'src/entities/product-brand-sku.entity';
import { ProductBrand } from 'src/entities/product-brand.entity';

@Injectable()
export class SalePointService {
  constructor(
    @InjectRepository(SalePoint)
    private readonly _salepointRepo: Repository<SalePoint>,
    @InjectRepository(Expense)
    private readonly _expenseRepo: Repository<Expense>,
    @InjectRepository(DailyReportSnapshot)
    private readonly _dailyreportsnapshotRepo: Repository<DailyReportSnapshot>,
    @Inject('RESPONSE-SERVICE') private res: ResponseService,
    private readonly _dataSource: DataSource,
  ) {}

  async createSalePointEntiries(body: CreateSalePoint[], req: Request) {
    try {
      if (body.length > 0) {
        // const recordcreated_at = body.at(0)?.recordcreated_at ?? new Date();
        // recordcreated_at.setHours(0, 0, 0, 0);

        const recordcreated_at = new Date(
          body.at(0)?.recordcreated_at ?? Date.now(),
        );

        //const startOfDay = new Date(recordcreated_at);
        recordcreated_at.setHours(0, 0, 0, 0);

        // Prevent submitting the same report date twice.
        const existingReport = await this._dailyreportsnapshotRepo.findOne({
          where: {
            dailyreportDate: recordcreated_at as any,
          },
          select: {
            id: true,
          },
        });

        if (existingReport) {
          return this.res.generateError(
            'Daily Report has already been submitted for this date',
            req,
          );
        }

        return await this._dataSource.transaction(async (manager) => {
          const salepointRepo = manager.getRepository(SalePoint);
          const referenceNo = body.at(0)?.referenceNo;
          const customerId = body.at(0)?.customerId;
          const checkSalePointEntriesAlreadyExists: SalePoint[] =
            await salepointRepo
              .createQueryBuilder('salepoint')
              .where('salepoint.referenceNo = :referenceNo', { referenceNo })
              .execute();

          if (checkSalePointEntriesAlreadyExists.length > 0) {
            return this.res.generateError(
              'SalePoint Entries already exists against Reference Number',
              req,
            );
          }

          const payload: SalePoint[] = body.map(
            (item) =>
              ({
                referenceNo: item.referenceNo,
                customerId: item.customerId,
                productId: item.productId,
                productBrandId: item.productBrandId,
                productBrandSkuId: item.productBrandSkuId,
                transactionCategory: item.transactionCategory,
                report: item.report,
                weight: item.weight,
                pureWeight: item.pureWeight,
                qty: item.qty,
                amount: item.amount,
                difference: item.difference,
                differenceTotal: item.differenceTotal,
                making: item.making,
                makingTotal: item.makingTotal,
                refining: item.refining,
                refiningTotal: item.refiningTotal,
                karat: item.karat,
                rate: item.rate,
                status: item.status,
                recordcreated_at: item.recordcreated_at,
                productType: item.productType,
                descriptionNote: item.descriptionNote,
                recordedBy: item.recordedBy,
                customerRepresentative: item.customerRepresentative,
                isSilver: item.isSilver ?? false,
              }) as SalePoint,
          );

          const salepointentries = salepointRepo.create(payload);
          await salepointRepo.save(salepointentries);

          const customerBalanceRepo = manager.getRepository(CustomerBalance);
          const customerBalance = await customerBalanceRepo.findOne({
            where: {
              customerId: customerId as any,
            },
            lock: {
              mode: 'pessimistic_write',
            },
          });

          if (customerBalance) {
            let weight = Number(customerBalance.weight ?? 0);
            let amount = Number(customerBalance.amount ?? 0);
            let silverWeight = Number(customerBalance.silverWeight ?? 0);

            for (const entry of salepointentries) {
              const productType = String(entry.productType ?? '').toUpperCase();

              if (productType !== 'CLAIM') {
                const isCashableproductType =
                  /TESTING|MAKING|REFINING|DIFFERENCE/.test(productType);

                // Determine transaction direction
                const category = String(
                  entry.transactionCategory,
                ).toUpperCase();

                const multiplier =
                  category === 'GIVEN' || category === 'BILL RECEIVED'
                    ? -1
                    : category === 'RECEIVED' || category === 'BILL GIVEN'
                      ? 1
                      : 0;

                if (multiplier === 0) {
                  continue;
                }

                // Cash-based entries
                const isCash = productType === 'CASH' || isCashableproductType;

                const entryqty = Number(entry.qty ?? 0);
                const entryweight = Number(entry.weight ?? 0);
                const entrypureWeight = Number(entry.pureWeight ?? 0);
                const entryamount = Number(entry.amount ?? 0);

                // Apply transaction-specific adjustment
                if (isCash) {
                  amount += entryamount * multiplier;
                } else if (
                  productType === 'LAB' ||
                  productType === 'GINNI' ||
                  productType === 'COIN'
                ) {
                  weight += Number((entrypureWeight * multiplier).toFixed(3));
                } else if (productType === 'BAR') {
                  weight += Number(
                    (entryqty * entryweight * multiplier).toFixed(3),
                  );
                } else if (productType === 'PC') {
                  weight += Number((entryweight * multiplier).toFixed(3));
                } else if (
                  productType === 'RATEWORK' ||
                  productType === 'OPENING'
                ) {
                  amount += entryamount * multiplier;
                  if (entry.isSilver) {
                    silverWeight += Number(
                      (entryweight * multiplier).toFixed(3),
                    );
                  } else {
                    weight += Number((entryweight * multiplier).toFixed(3));
                  }
                  // if (productType === 'RATEWORK') {
                  //   if (entry.isSilver) {
                  //     silverWeight += Number(((entryweight * -1) * multiplier).toFixed(3));
                  //   } else {
                  //     weight += Number(((entryweight * -1) * multiplier).toFixed(3));
                  //   }
                  // }
                  // else {
                  // if (entry.isSilver) {
                  //   silverWeight += Number((entryweight * multiplier).toFixed(3));
                  // } else {
                  //   weight += Number((entryweight * multiplier).toFixed(3));
                  // }
                  //}
                } else if (productType === 'SILVER') {
                  silverWeight += Number((entryweight * multiplier).toFixed(3));
                }
              }
            }

            if (salepointentries.length > 0) {
              customerBalance.weight = String(weight);
              customerBalance.silverWeight = String(silverWeight);
              customerBalance.amount = String(amount);
              await customerBalanceRepo.save(customerBalance);
            }
          }
          return this.res.generateResponse(
            200,
            'Sale Point Entries created successfully',
            null,
            req,
          );
        });
      } else {
        return this.res.generateResponse(
          200,
          'No Sale Point Entries created',
          null,
          req,
        );
      }
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }

  async updateSalePointEntiries(
    id: number,
    body: CreateSalePoint,
    req: Request,
  ) {
    try {
      // Fetch GINNI record
      const ginniRecord = await this._salepointRepo.findOne({
        where: { id },
      });

      if (!ginniRecord) {
        return this.res.generateError(
          'SalePoint record not found for Update',
          req,
        );
      }

      if (
        !String(ginniRecord.productType ?? '')
          .toUpperCase()
          .includes('GINNI')
      ) {
        return this.res.generateError(
          'Provided record is not a GINNI entry',
          req,
        );
      }

      return await this._dataSource.transaction(async (manager) => {
        const salepointRepo = manager.getRepository(SalePoint);

        const customerId = body.customerId;
        const customerBalanceRepo = manager.getRepository(CustomerBalance);
        const customerBalance = await customerBalanceRepo.findOne({
          where: {
            customerId: customerId as any,
          },
          lock: {
            mode: 'pessimistic_write',
          },
        });

        if (customerBalance) {
          let weight = Number(customerBalance.weight ?? 0);

          // Determine transaction direction
          const category = String(body.transactionCategory).toUpperCase();

          const multiplier =
            category === 'GIVEN' ? -1 : category === 'RECEIVED' ? 1 : 0;

          const entrypureWeightOld = Number(ginniRecord.pureWeight ?? 0);
          const entrypureWeightCurrent = Number(body.pureWeight ?? 0);

          weight -= Number((entrypureWeightOld * multiplier).toFixed(3));
          weight += Number((entrypureWeightCurrent * multiplier).toFixed(3));

          customerBalance.weight = String(weight);
          await customerBalanceRepo.save(customerBalance);
        }

        // Update SalePoint in Database
        const updatesalepoint = await salepointRepo
          .createQueryBuilder('salepoint')
          .update()
          .set({
            // referenceNo: body.referenceNo,
            // customerId: body.customerId,
            // productId: body.productId,
            // productBrandId: body.productBrandId,
            // productBrandSkuId: body.productBrandSkuId,
            // transactionCategory: body.transactionCategory,
            report: body.report,
            weight: body.weight,
            pureWeight: body.pureWeight,
            // qty: body.qty,
            // amount: body.amount,
            // difference: body.difference,
            // differenceTotal: body.differenceTotal,
            // making: body.making,
            // makingTotal: body.makingTotal,
            // refining: body.refining,
            // refiningTotal: body.refiningTotal,
            // karat: body.karat,
            // rate: body.rate,
            // status: "SUBMITTED",
            // recordcreated_at: body.recordcreated_at,
            // productType: body.productType,
            // descriptionNote: body.descriptionNote,
            // recordedBy: body.recordedBy,
            // customerRepresentative: body.customerRepresentative,
          })
          .where('id = :id', { id })
          .execute();

        // if salepoint entry not update return error message
        if (!updatesalepoint.affected)
          return this.res.generateError(
            'salepoint entry not updated, internal server issues',
            req,
          );

        /// Return success message
        return this.res.generateResponse(
          HttpStatus.OK,
          'Salepoint Entry Updated Successfully',
          [],
          req,
        );
      });
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }

  async getAllSalePointEntiries(params: SalePointDto, req: Request) {
    try {
      const { startDate, endDate, customerId, referenceNo } = params;

      if ((startDate ?? '') == '' || (endDate ?? '') == '') {
        return this.res.generateError(
          'Start & End Dates are required to extract Sale Point Entries.',
          req,
        );
      }

      const start = new Date(startDate);
      start.setHours(0, 0, 0, 0);

      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);

      const where: any = {
        recordcreated_at: Between(start, end),
        transactionCategory: Not(In(['Bill Received', 'Bill Given'])),
        //productType: Not('RateWork'),
        productType: Not(In(['RateWork', 'Opening'])),
      };
      where.isDeleted = false;

      if (customerId !== undefined) {
        where.customerId = customerId;
      }

      if (referenceNo !== undefined) {
        where.referenceNo = referenceNo;
      }

      const salepointentries = await this._salepointRepo.find({
        where,
        select: {
          id: true,
          referenceNo: true,
          customerId: true,
          productId: true,
          productBrandId: true,
          productBrandSkuId: true,
          transactionCategory: true,
          report: true,
          weight: true,
          pureWeight: true,
          qty: true,
          amount: true,
          difference: true,
          differenceTotal: true,
          making: true,
          makingTotal: true,
          refining: true,
          refiningTotal: true,
          karat: true,
          rate: true,
          status: true,
          recordcreated_at: true,
          productType: true,
          descriptionNote: true,
          recordedBy: true,
          customerRepresentative: true,
          isSilver: true,
          customer: {
            customerName: true,
            id: true, // Required by TypeORM to map relations properly
          },
          product: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrand: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrandSku: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
        },
        relations: {
          customer: true,
          product: true,
          productBrand: true,
          productBrandSku: true,
        },
        order: {
          id: 'ASC',
        },
      });

      const result = salepointentries.map((entry) => ({
        ...entry,
        totalgm:
          entry.productType.toLowerCase() == 'lab' ||
          entry.productType.toLowerCase() == 'ginni' ||
          entry.productType.toLowerCase() == 'pc' ||
          entry.productType.toLowerCase() == 'silver'
            ? Number(entry.weight ?? 0)
            : Number(entry.qty ?? 0) * Number(entry.weight ?? 0),
      }));

      const expenseEntries: Expense[] = [];

      if (customerId == undefined) {
        const whereforExpense: any = {
          expenseDate: Between(start, end),
          isDeleted: false,
        };
        const expenses = await this._expenseRepo.find({
          where: whereforExpense,
          select: {
            id: true,
            productId: true,
            amount: true,
            expenseType: true,
            description: true,
            expenseDate: true,
            product: {
              name: true,
              id: true, // Required by TypeORM to map relations properly
            },
          },
          order: {
            id: 'ASC',
          },
          relations: {
            product: true,
          },
        });
        for (const expense of expenses) {
          expenseEntries.push(expense);
        }
      }

      const response = {
        salePointEntries: result,
        expenseEntries: expenseEntries,
      };

      return this.res.generateResponse(
        HttpStatus.OK,
        'Sale Point Entries retrieved successfully',
        response,
        req,
      );
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }

  async findSalePointEntiriesByReferenceNo(referenceNo: string) {
    const where: any = {
      referenceNo: referenceNo,
      isDeleted: false,
    };
    const salepointentries = await this._salepointRepo.find({
      where,
      select: {
        id: true,
        referenceNo: true,
        customerId: true,
        productId: true,
        productBrandId: true,
        productBrandSkuId: true,
        transactionCategory: true,
        report: true,
        weight: true,
        pureWeight: true,
        qty: true,
        amount: true,
        difference: true,
        differenceTotal: true,
        making: true,
        makingTotal: true,
        refining: true,
        refiningTotal: true,
        karat: true,
        rate: true,
        status: true,
        recordcreated_at: true,
        productType: true,
        descriptionNote: true,
        recordedBy: true,
        customerRepresentative: true,
        isSilver: true,
        customer: {
          customerName: true,
          id: true, // Required by TypeORM to map relations properly
        },
        product: {
          name: true,
          id: true, // Required by TypeORM to map relations properly
        },
        productBrand: {
          name: true,
          id: true, // Required by TypeORM to map relations properly
        },
        productBrandSku: {
          name: true,
          id: true, // Required by TypeORM to map relations properly
        },
      },
      relations: {
        customer: true,
        product: true,
        productBrand: true,
        productBrandSku: true,
      },
      order: {
        id: 'ASC',
      },
    });
    return salepointentries;
  }

  async deleteSalePointEntryById(id: number, req: Request) {
    try {
      const findsalepointentry = await this._salepointRepo.findOneBy({
        id: +id,
      });

      if (!findsalepointentry) {
        throw new HttpException(
          'Sale Point Entry not found',
          HttpStatus.NOT_FOUND,
        );
      }

      const updatesalepointentry = await this._salepointRepo
        .createQueryBuilder('salepoint')
        .update()
        .set({
          isDeleted: true,
          deleted_at: new Date(),
        })
        .where('id = :id', { id })
        .execute();

      // if product not update return error message
      if (!updatesalepointentry.affected)
        throw new Error('Sale Point Entry not updated, internal server issues');

      /// Return success message
      return this.res.generateResponse(
        HttpStatus.OK,
        'Sale Point Entry Deleted Successfully',
        [],
        req,
      );
    } catch (error) {
      return this.res.generateError(error, req);
    }
  }

  async getAllSalePointEntiriesForCustomerledger(
    params: SalePointDto,
    req: Request,
  ) {
    try {
      const { startDate, endDate, customerId, referenceNo } = params;

      // if ((startDate ?? '') == '' || (endDate ?? '') == '') {
      //   return this.res.generateError(
      //     'Start & End Dates are required to extract Sale Point Entries.',
      //     req,
      //   );
      // }

      const where: any = {
        // recordcreated_at: Between(start, end),
        // // transactionCategory: Not(In(['Bill Received', 'Bill Given'])),
        // // productType: Not('RateWork'),'
        productType: Not('Claim'),
        isDeleted: false,
      };

      if (startDate !== undefined && endDate !== undefined) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);

        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);

        where.recordcreated_at = Between(start, end);
      }

      if (customerId !== undefined) {
        where.customerId = customerId;
      }

      if (referenceNo !== undefined) {
        where.referenceNo = referenceNo;
      }

      const salepointentries = await this._salepointRepo.find({
        where,
        select: {
          id: true,
          referenceNo: true,
          customerId: true,
          productId: true,
          productBrandId: true,
          productBrandSkuId: true,
          transactionCategory: true,
          report: true,
          weight: true,
          pureWeight: true,
          qty: true,
          amount: true,
          difference: true,
          differenceTotal: true,
          making: true,
          makingTotal: true,
          refining: true,
          refiningTotal: true,
          karat: true,
          rate: true,
          status: true,
          recordcreated_at: true,
          productType: true,
          descriptionNote: true,
          recordedBy: true,
          customerRepresentative: true,
          isSilver: true,
          customer: {
            customerName: true,
            id: true, // Required by TypeORM to map relations properly
          },
          product: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrand: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrandSku: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
        },
        relations: {
          customer: true,
          product: true,
          productBrand: true,
          productBrandSku: true,
        },
        order: {
          recordcreated_at: 'DESC',
        },
      });

      const resultSet = salepointentries.map((entry) => ({
        ...entry,
        isEditable:
          String(entry.productType ?? '').toUpperCase() === 'GINNI' &&
          String(entry.status ?? '').toUpperCase() === 'PENDING',
      }));

      return this.res.generateResponse(
        HttpStatus.OK,
        'Sale Point Entries retrieved successfully',
        resultSet,
        req,
      );
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }

  async submitDailyReport(params: DailyReportSubmitDto, req: Request) {
    try {
      const { dailyreportDate } = params;
      if ((dailyreportDate ?? '') == '') {
        return this.res.generateError(
          'Daily Report Date is required to submit Daily Report',
          req,
        );
      }
      return await this._dataSource.transaction(async (manager) => {
        const inventorysnapshotRepo = manager.getRepository(InventorySnapshot);
        const salepointRepo = manager.getRepository(SalePoint);
        const dailyreportsnapshotRepo =
          manager.getRepository(DailyReportSnapshot);
        const productRepo = manager.getRepository(Product);
        const expenseRepo = manager.getRepository(Expense);

        // Prevent submitting the same report date twice.
        const existingReport = await dailyreportsnapshotRepo.findOne({
          where: {
            dailyreportDate: dailyreportDate as any,
          },
          select: {
            id: true,
          },
        });

        if (existingReport) {
          return this.res.generateError(
            'Daily Report has already been submitted for this date',
            req,
          );
        }

        const cashproduct = await productRepo.findOneBy({ name: 'CASH' });

        const labproduct = await productRepo.findOneBy({ name: 'LAB' });

        const claimBrands = await productRepo
          .createQueryBuilder('product')
          .innerJoin('product.productBrands', 'brand')
          .select('brand.id', 'brandId')
          .addSelect('brand.name', 'brandName')
          .where('product.name = :name', { name: 'Claim' })
          .getRawMany();

        const claimCashBrandId = claimBrands.find(
          (item) => item.brandName === 'Cash',
        )?.brandId;

        const claimGoldBrandId = claimBrands.find(
          (item) => item.brandName === 'Gold',
        )?.brandId;

        const claimSilverBrandId = claimBrands.find(
          (item) => item.brandName === 'Silver',
        )?.brandId;

        const silver999 = await productRepo
          .createQueryBuilder('product')
          .innerJoin(ProductBrand, 'brand', 'brand.productId = product.id')
          .innerJoin(ProductBrandSku, 'sku', 'sku.productBrandId = brand.id')
          .select('product.id', 'productId')
          .addSelect('brand.id', 'brandId')
          .addSelect('sku.id', 'brandSkuId')
          .where('product.name = :productName', {
            productName: 'Silver',
          })
          .andWhere('brand.name = :brandName', {
            brandName: '999',
          })
          .andWhere('sku.name = :skuName', {
            skuName: '999',
          })
          .getRawOne();

        const silverProductId = silver999?.productId;
        const silverBrandId = silver999?.brandId;
        const silverBrandSkuId = silver999?.brandSkuId;

        if (
          !cashproduct ||
          !labproduct ||
          !claimCashBrandId ||
          !claimGoldBrandId ||
          !claimSilverBrandId ||
          !silverProductId ||
          !silverBrandId ||
          !silverBrandSkuId
        ) {
          return this.res.generateError(
            "Products doesn't exists coudn't able to submit Daily Report",
            req,
          );
        }

        const start = new Date(dailyreportDate);
        start.setHours(0, 0, 0, 0);

        const end = new Date(dailyreportDate);
        end.setHours(23, 59, 59, 999);

        const where: any = {
          recordcreated_at: Between(start, end),
          transactionCategory: Not(In(['Bill Received', 'Bill Given'])),
          //productType: Not('RateWork'),
          productType: Not(In(['RateWork', 'Opening'])),
        };
        where.isDeleted = false;

        const salepointentries = await salepointRepo.find({
          where,
          select: {
            id: true,
            referenceNo: true,
            customerId: true,
            productId: true,
            productBrandId: true,
            productBrandSkuId: true,
            transactionCategory: true,
            productType: true,
            weight: true,
            qty: true,
            amount: true,
            product: {
              name: true,
              id: true, // Required by TypeORM to map relations properly
            },
            productBrand: {
              name: true,
              id: true, // Required by TypeORM to map relations properly
            },
          },
          relations: {
            product: true,
          },
        });

        const whereforExpense: any = {
          expenseDate: Between(start, end),
          isDeleted: false,
        };
        const expenses = await expenseRepo.find({
          where: whereforExpense,
          select: {
            id: true,
            productId: true,
            amount: true,
            expenseType: true,
            description: true,
            expenseDate: true,
            product: {
              name: true,
              id: true, // Required by TypeORM to map relations properly
            },
          },
          order: {
            id: 'ASC',
          },
          relations: {
            product: true,
          },
        });

        if (salepointentries.length == 0 && expenses.length == 0) {
          return this.res.generateError(
            'No Entries Found for this date to submit Daily Report.',
            req,
          );
        }

        const inventorysnapshotentries = await inventorysnapshotRepo.find({
          select: {
            id: true,
            productId: true,
            productBrandId: true,
            productBrandSkuId: true,
            weight: true,
            qty: true,
            amount: true,
          },
          lock: {
            mode: 'pessimistic_write',
          },
        });

        let dailyReportSnapshots = inventorysnapshotentries.map((snapshot) =>
          dailyreportsnapshotRepo.create({
            productId: snapshot.productId ?? 0,
            productBrandId: snapshot.productBrandId,
            productBrandSkuId: snapshot.productBrandSkuId,
            qty: snapshot.qty,
            weight: snapshot.weight,
            amount: snapshot.amount,
            dailyreportDate: start,
          }),
        );

        if (dailyReportSnapshots.length > 0) {
          await dailyreportsnapshotRepo.save(dailyReportSnapshots);
        }

        // Composite key for identifying a snapshot
        const getSnapshotKey = (
          productId: number,
          productBrandId: number | null,
          productBrandSkuId: number | null,
        ) =>
          `${productId}_${productBrandId ?? 'NULL'}_${productBrandSkuId ?? 'NULL'}`;

        // Map existing snapshots for fast lookup
        const snapshotMap = new Map<string, InventorySnapshot>();

        for (const snapshot of inventorysnapshotentries) {
          snapshotMap.set(
            getSnapshotKey(
              snapshot.productId,
              snapshot.productBrandId,
              snapshot.productBrandSkuId,
            ),
            snapshot,
          );
        }

        // Aggregate all SalePoint adjustments
        const adjustmentMap = new Map<
          string,
          {
            productId: number;
            productBrandId: number | null;
            productBrandSkuId: number | null;
            qty: number;
            weight: number;
            amount: number;
          }
        >();

        for (const entry of expenses) {
          const key = getSnapshotKey(entry.productId, null, null);

          const multiplier = -1;

          // Get or initialize aggregate
          let adjustment = adjustmentMap.get(key);

          if (!adjustment) {
            adjustment = {
              productId: entry.productId,
              productBrandId: null,
              productBrandSkuId: null,
              qty: 0,
              weight: 0,
              amount: 0,
            };

            adjustmentMap.set(key, adjustment);
          }

          const amount = Number(entry.amount ?? 0);

          // Apply transaction-specific adjustment
          adjustment.amount += amount * multiplier;
        }

        for (const entry of salepointentries) {
          // Determine product type
          const productType = String(entry.productType ?? '').toUpperCase();

          const isCashableproductType =
            /TESTING|MAKING|REFINING|DIFFERENCE/.test(productType);

          const isClaimProductType = productType === 'CLAIM';
          const isClaimCashBrand =
            isClaimProductType && entry.productBrandId === claimCashBrandId;
          const isClaimGoldBrand =
            isClaimProductType && entry.productBrandId === claimGoldBrandId;
          const isClaimSilverBrand =
            isClaimProductType && entry.productBrandId === claimSilverBrandId;

          let snapshotProductId = entry.productId as any;
          let snapshotProductBrandId = entry.productBrandId as any;
          let snapshotProductBrandSkuId = entry.productBrandSkuId as any;

          if (isCashableproductType || isClaimCashBrand) {
            snapshotProductId = cashproduct.id;
            snapshotProductBrandId = null;
            snapshotProductBrandSkuId = null;
          } else if (isClaimGoldBrand) {
            snapshotProductId = labproduct.id;
            snapshotProductBrandId = null;
            snapshotProductBrandSkuId = null;
          } else if (isClaimSilverBrand) {
            snapshotProductId = silverProductId;
            snapshotProductBrandId = silverBrandId;
            snapshotProductBrandSkuId = silverBrandSkuId;
          }

          const key = getSnapshotKey(
            snapshotProductId,
            snapshotProductBrandId,
            snapshotProductBrandSkuId,
          );

          // Determine transaction direction
          const category = String(entry.transactionCategory).toUpperCase();

          const multiplier =
            category === 'GIVEN' ? -1 : category === 'RECEIVED' ? 1 : 0;

          if (multiplier === 0) {
            continue;
          }

          const productName = String(entry.product?.name ?? '').toUpperCase();
          const productBrandName = String(
            entry.productBrand?.name ?? '',
          ).toUpperCase();

          // Cash-based entries
          const isCash =
            productName === 'CASH' || isCashableproductType || isClaimCashBrand;

          // Get or initialize aggregate
          let adjustment = adjustmentMap.get(key);

          if (!adjustment) {
            adjustment = {
              // productId: isCashableproductType || isClaimCashBrand
              //   ? cashproduct.id
              //   : entry.productId,
              // productBrandId: isCashableproductType || isClaimCashBrand
              //   ? null
              //   : (entry.productBrandId ?? null),
              // productBrandSkuId: isCashableproductType || isClaimCashBrand
              //   ? null
              //   : (entry.productBrandSkuId ?? null),
              productId: snapshotProductId,
              productBrandId: snapshotProductBrandId ?? null,
              productBrandSkuId: snapshotProductBrandSkuId ?? null,
              qty: 0,
              weight: 0,
              amount: 0,
            };

            adjustmentMap.set(key, adjustment);
          }

          const qty = Number(entry.qty ?? 0);
          const weight = Number(entry.weight ?? 0);
          const amount = Number(entry.amount ?? 0);

          // Apply transaction-specific adjustment
          if (isCash) {
            adjustment.amount += amount * multiplier;
          } else if (productName === 'LAB' || productName === 'GINNI') {
            adjustment.weight += Number((weight * multiplier).toFixed(3));
          } else if (productName === 'COIN' || productName === 'BAR') {
            adjustment.qty += qty * multiplier;
            adjustment.weight += Number((qty * weight * multiplier).toFixed(3));
          } else if (productName === 'PC') {
            adjustment.qty += qty * multiplier;
            adjustment.weight += Number((weight * multiplier).toFixed(3));
          } else if (productName === 'SILVER') {
            if (productBrandName !== '999') {
              adjustment.qty += qty * multiplier;
            }
            adjustment.weight += Number((weight * multiplier).toFixed(3));
          } else if (productName === 'CLAIM') {
            adjustment.weight += Number((weight * multiplier).toFixed(3));
          }
        }

        // Apply aggregated adjustments to snapshots
        const updatedSnapshots: InventorySnapshot[] = [];

        for (const [key, adjustment] of adjustmentMap) {
          let snapshot = snapshotMap.get(key);

          // Create snapshot if it doesn't exist
          if (!snapshot) {
            const payload: InventorySnapshot | any = {
              productId: adjustment.productId,
              productBrandId: adjustment.productBrandId,
              productBrandSkuId: adjustment.productBrandSkuId,
              qty: 0,
              weight: 0,
              amount: 0,
            };

            snapshot = inventorysnapshotRepo.create(
              payload as InventorySnapshot,
            );
          }

          // Update balances
          snapshot.qty = String(Number(snapshot.qty ?? 0) + adjustment.qty);

          snapshot.weight = String(
            (Number(snapshot.weight ?? 0) + adjustment.weight).toFixed(3),
          );

          snapshot.amount = String(
            Number(snapshot.amount ?? 0) + adjustment.amount,
          );

          updatedSnapshots.push(snapshot);
        }

        // Save all modified inventory snapshots in bulk
        if (updatedSnapshots.length > 0) {
          await inventorysnapshotRepo.save(updatedSnapshots);
        }

        if (dailyReportSnapshots.length == 0) {
          dailyReportSnapshots = updatedSnapshots.map((snapshot) =>
            dailyreportsnapshotRepo.create({
              productId: snapshot.productId ?? 0,
              productBrandId: snapshot.productBrandId,
              productBrandSkuId: snapshot.productBrandSkuId,
              qty: '0',
              weight: '0',
              amount: '0',
              dailyreportDate: start,
            }),
          );
          await dailyreportsnapshotRepo.save(dailyReportSnapshots);
        }

        return this.res.generateResponse(
          200,
          'Daily Report submitted successfully.',
          {
            dailyreportDate,
            totalSalePointEntries: salepointentries.length,
            updatedInventorySnapshots: updatedSnapshots.length,
            dailyReportSnapshots: dailyReportSnapshots.length,
            //adjustmentMap: Array.from(adjustmentMap.values()),
            //updatedSnapshots: updatedSnapshots
          },
          req,
        );
      });
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }

  async getInventorySnapshotOpening(
    params: DailyReportSubmitDto,
    req: Request,
  ) {
    try {
      const { dailyreportDate } = params;
      if ((dailyreportDate ?? '') == '') {
        // return this.res.generateResponse(
        //     400,
        //     'Daily Report Date is required to get Inventory Snapshot Opening',
        //     null,
        //     req,
        //   );
        return this.res.generateError(
          'Daily Report Date is required to get Inventory Snapshot Opening',
          req,
        );
      }

      return await this._dataSource.transaction(async (manager) => {
        const productRepo = manager.getRepository(Product);
        const dailyreportsnapshotRepo =
          manager.getRepository(DailyReportSnapshot);

        // Prevent submitting the same report date twice.
        const existingReport = await dailyreportsnapshotRepo.findOne({
          where: {
            dailyreportDate: dailyreportDate as any,
          },
          select: {
            id: true,
          },
        });

        const data = await productRepo
          .createQueryBuilder('product')

          // Aggregate inventory snapshots once, grouped by product
          .leftJoin(
            (qb) =>
              qb
                .select('snapshot.productId', 'productId')
                .addSelect('SUM(snapshot.qty)', 'qty')
                .addSelect('SUM(snapshot.weight)', 'weight')
                .addSelect('SUM(snapshot.amount)', 'amount')
                .from(
                  existingReport ? DailyReportSnapshot : InventorySnapshot,
                  'snapshot',
                )
                .where(
                  existingReport
                    ? 'snapshot.dailyreportDate = :dailyreportDate'
                    : '1 = 1',
                  existingReport ? { dailyreportDate } : {},
                )
                .groupBy('snapshot.productId'),
            'stock',
            'stock.productId = product.id',
          )
          .select('product.id', 'productId')
          .addSelect('product.name', 'productName')
          .addSelect('COALESCE(stock.qty, 0)', 'qty')
          .addSelect('COALESCE(stock.weight, 0)', 'weight')
          .addSelect('COALESCE(stock.amount, 0)', 'amount')
          .where('product.isActive = :isActive', { isActive: true })
          .orderBy('product.id', 'ASC')
          .getRawMany();

        const inventorySnapshot = data.map((item) => ({
          productId: Number(item.productId),
          productName: item.productName,
          qty: Number(item.qty),
          weight: Number(item.weight),
          amount: Number(item.amount),
        }));
        return this.res.generateResponse(
          HttpStatus.OK,
          'Inventory Snapshot Opening Fetched Successfully',
          inventorySnapshot,
          req,
        );
      });
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }

  async getAllSalePointClaimEntiries(params: SalePointDto, req: Request) {
    try {
      const { startDate, endDate, customerId, referenceNo } = params;

      // if ((startDate ?? '') == '' || (endDate ?? '') == '') {
      //   return this.res.generateError(
      //     'Start & End Dates are required to extract Sale Point Entries.',
      //     req,
      //   );
      // }

      // const start = new Date(startDate);
      // start.setHours(0, 0, 0, 0);

      // const end = new Date(endDate);
      // end.setHours(23, 59, 59, 999);

      const where: any = {
        // recordcreated_at: Between(start, end),
        // // transactionCategory: Not(In(['Bill Received', 'Bill Given'])),
        // // productType: Not('RateWork'),'
        productType: 'Claim',
        isDeleted: false,
      };

      if (startDate !== undefined && endDate !== undefined) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);

        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);

        where.recordcreated_at = Between(start, end);
      }

      if (customerId !== undefined) {
        where.customerId = customerId;
      }

      if (referenceNo !== undefined) {
        where.referenceNo = referenceNo;
      }

      const salepointentries = await this._salepointRepo.find({
        where,
        select: {
          id: true,
          referenceNo: true,
          customerId: true,
          productId: true,
          productBrandId: true,
          productBrandSkuId: true,
          transactionCategory: true,
          report: true,
          weight: true,
          pureWeight: true,
          qty: true,
          amount: true,
          difference: true,
          differenceTotal: true,
          making: true,
          makingTotal: true,
          refining: true,
          refiningTotal: true,
          karat: true,
          rate: true,
          status: true,
          recordcreated_at: true,
          productType: true,
          descriptionNote: true,
          recordedBy: true,
          customerRepresentative: true,
          isSilver: true,
          customer: {
            customerName: true,
            id: true, // Required by TypeORM to map relations properly
          },
          product: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrand: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrandSku: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
        },
        relations: {
          customer: true,
          product: true,
          productBrand: true,
          productBrandSku: true,
        },
        order: {
          recordcreated_at: 'DESC',
        },
      });

      return this.res.generateResponse(
        HttpStatus.OK,
        'Sale Point Entries retrieved successfully',
        salepointentries,
        req,
      );
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }

  // @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  // async updatePendingGinniEntries() {
  //   try {
  //     // Calculate date 10 days ago
  //     const cutoffDate = new Date();
  //     cutoffDate.setDate(cutoffDate.getDate() - 10);

  //     const result = await this._salepointRepo
  //       .createQueryBuilder()
  //       .update(SalePoint)
  //       .set({
  //         status: 'SUBMITTED',
  //       })
  //       .where('UPPER(productType) = :productType', {
  //         productType: 'GINNI',
  //       })
  //       .andWhere('UPPER(status) = :status', {
  //         status: 'PENDING',
  //       })
  //       .andWhere('recordcreated_at <= :cutoffDate', {
  //         cutoffDate,
  //       })
  //       .execute();

  //     console.log(
  //       `GINNI cron completed. Updated records: ${result.affected ?? 0}`,
  //     );
  //   } catch (error) {
  //     console.error('GINNI scheduled job failed:', error);
  //   }
  // }

  async getAllSalePointEntiriesForCustomerProductAndDates(
    params: SalePointDtoForCustomerProductAndDates,
    req: Request,
  ) {
    try {
      const { startDate, endDate, customerId, productId } = params;

      const where: any = {
        // recordcreated_at: Between(start, end),
        // // transactionCategory: Not(In(['Bill Received', 'Bill Given'])),
        // // productType: Not('RateWork'),'
        // productType: Not('Claim'),
        isDeleted: false,
      };

      if (startDate !== undefined && endDate !== undefined) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);

        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);

        where.recordcreated_at = Between(start, end);
      }

      if (customerId !== undefined) {
        where.customerId = customerId;
      }

      if (productId !== undefined) {
        where.productId = productId;
      }

      const salepointentries = await this._salepointRepo.find({
        where,
        select: {
          id: true,
          referenceNo: true,
          customerId: true,
          productId: true,
          productBrandId: true,
          productBrandSkuId: true,
          transactionCategory: true,
          report: true,
          weight: true,
          pureWeight: true,
          qty: true,
          amount: true,
          difference: true,
          differenceTotal: true,
          making: true,
          makingTotal: true,
          refining: true,
          refiningTotal: true,
          karat: true,
          rate: true,
          status: true,
          recordcreated_at: true,
          productType: true,
          descriptionNote: true,
          recordedBy: true,
          customerRepresentative: true,
          isSilver: true,
          customer: {
            customerName: true,
            id: true, // Required by TypeORM to map relations properly
          },
          product: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrand: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
          productBrandSku: {
            name: true,
            id: true, // Required by TypeORM to map relations properly
          },
        },
        relations: {
          customer: true,
          product: true,
          productBrand: true,
          productBrandSku: true,
        },
        order: {
          recordcreated_at: 'DESC',
        },
      });

      // const resultSet = salepointentries.map(entry => ({
      //   ...entry,
      //   isEditable:
      //     String(entry.productType ?? '').toUpperCase() === 'GINNI' &&
      //     String(entry.status ?? '').toUpperCase() === 'PENDING'
      // }));

      return this.res.generateResponse(
        HttpStatus.OK,
        'Sale Point Entries retrieved successfully',
        salepointentries,
        req,
      );
    } catch (error) {
      return this.res.generateError(error || 'Something went wrong', req);
    }
  }
}
