import { Buffer } from 'node:buffer'
import {
  AmountType,
  CodeType,
  CountryIDType,
  CreditorFinancialAccountType,
  CreditorFinancialInstitutionType,
  CrossIndustryInvoiceType,
  CurrencyCodeType,
  DateTimeType,
  DocumentCodeType,
  DocumentContextParameterType,
  DocumentLineDocumentType,
  ExchangedDocumentContextType,
  ExchangedDocumentType,
  HeaderTradeAgreementType,
  HeaderTradeDeliveryType,
  HeaderTradeSettlementType,
  IDType,
  LineTradeAgreementType,
  LineTradeDeliveryType,
  LineTradeSettlementType,
  PaymentMeansCodeType,
  PercentType,
  QuantityType,
  SupplyChainEventType,
  SupplyChainTradeLineItemType,
  SupplyChainTradeTransactionType,
  TaxCategoryCodeType,
  TaxRegistrationType,
  TaxTypeCodeType,
  TextType,
  TradeAddressType,
  TradePartyType,
  TradePaymentTermsType,
  TradePriceType,
  TradeProductType,
  TradeSettlementHeaderMonetarySummationType,
  TradeSettlementLineMonetarySummationType,
  TradeSettlementPaymentMeansType,
  TradeTaxType,
} from '@stafyniaksacha/facturx/models'
import { check, extract, generate, invoiceToXml, xmlToInvoice } from '@stafyniaksacha/facturx'
import { PDFDocument } from 'pdf-lib'
import { assertSourcePdfIdentity, parseVerifiedInvoice, paymentDeadlineRequired } from '@app/invoice-core'
import type { VatCategory, VerifiedInvoice } from '@app/invoice-core'

const EN16931_GUIDELINE = 'urn:cen.eu:en16931:2017'
const minorToAmount = (minor: number, currencyID: string) => {
  const printed = String(minor / 100)
  const amount = /^(\d+)(?:\.(\d{1,2}))?$/.exec(printed)
  const serializedMinor = amount
    ? BigInt(amount[1]! + (amount[2] ?? '').padEnd(2, '0'))
    : undefined
  if (!Number.isSafeInteger(minor) || serializedMinor !== BigInt(minor))
    throw new ZugferdRepresentationError('amount')
  return new AmountType({ value: minor / 100, currencyID })
}
const invoiceDate = (value: string) => value.replaceAll('-', '')

function party(
  partyData: VerifiedInvoice['buyer'] & { vatId?: string | undefined },
) {
  return new TradePartyType({
    name: new TextType({ value: partyData.name }),
    postalTradeAddress: new TradeAddressType({
      lineOne: new TextType({ value: partyData.street }),
      postcodeCode: new TextType({ value: partyData.postalCode }),
      cityName: new TextType({ value: partyData.city }),
      countryID: new CountryIDType({ value: partyData.countryCode }),
    }),
    ...(partyData.vatId
      ? {
          specifiedTaxRegistration: [
            new TaxRegistrationType({
              id: new IDType({ value: partyData.vatId, schemeID: 'VA' }),
            }),
          ],
        }
      : {}),
  })
}

function toFacturxInvoice(invoice: VerifiedInvoice): CrossIndustryInvoiceType {
  const currency = invoice.currency
  for (const line of invoice.lines) {
    if (
      /e/i.test(String(line.quantity)) ||
      (line.priceBasisQuantity !== undefined &&
        /e/i.test(String(line.priceBasisQuantity)))
    )
      throw new ZugferdRepresentationError('quantity')
  }
  const vat = (
    category: VatCategory,
    rateBasisPoints: number,
    taxableAmountMinor: number,
    taxAmountMinor?: number,
    exemptionReason?: string,
  ) =>
    new TradeTaxType({
      ...(taxAmountMinor === undefined
        ? {}
        : { calculatedAmount: minorToAmount(taxAmountMinor, currency) }),
      basisAmount: minorToAmount(taxableAmountMinor, currency),
      categoryCode: new TaxCategoryCodeType({ value: category }),
      typeCode: new TaxTypeCodeType({ value: 'VAT' }),
      ...(exemptionReason ? { exemptionReason: new TextType({ value: exemptionReason }) } : {}),
      ...(category === 'AE' && taxAmountMinor !== undefined
        ? { exemptionReasonCode: new CodeType({ value: 'VATEX-EU-AE' }) }
        : {}),
      rateApplicablePercent: new PercentType({ value: rateBasisPoints / 100 }),
    })

  return new CrossIndustryInvoiceType({
    exchangedDocumentContext: new ExchangedDocumentContextType({
      guidelineSpecifiedDocumentContextParameter:
        new DocumentContextParameterType({
          id: new IDType({ value: EN16931_GUIDELINE }),
        }),
    }),
    exchangedDocument: new ExchangedDocumentType({
      id: new IDType({ value: invoice.number }),
      typeCode: new DocumentCodeType({ value: '380' }),
      issueDateTime: new DateTimeType({
        dateTimeString: invoiceDate(invoice.issueDate),
        format: '102',
      }),
    }),
    supplyChainTradeTransaction: new SupplyChainTradeTransactionType({
      includedSupplyChainTradeLineItem: invoice.lines.map(
        (line, index) =>
          new SupplyChainTradeLineItemType({
            associatedDocumentLineDocument: new DocumentLineDocumentType({
              lineID: new IDType({ value: String(index + 1) }),
            }),
            specifiedTradeProduct: new TradeProductType({
              name: new TextType({ value: line.description }),
            }),
            specifiedLineTradeAgreement: new LineTradeAgreementType({
              netPriceProductTradePrice: new TradePriceType({
                chargeAmount: minorToAmount(line.unitPriceMinor, currency),
                ...(line.priceBasisQuantity !== undefined
                  ? {
                      basisQuantity: new QuantityType({
                        value: line.priceBasisQuantity,
                        unitCode: line.unitCode,
                      }),
                    }
                  : {}),
              }),
            }),
            specifiedLineTradeDelivery: new LineTradeDeliveryType({
              billedQuantity: new QuantityType({
                value: line.quantity,
                unitCode: line.unitCode,
              }),
            }),
            specifiedLineTradeSettlement: new LineTradeSettlementType({
              applicableTradeTax: [
                vat(
                  line.vatCategory,
                  line.vatRateBasisPoints,
                  line.netAmountMinor,
                ),
              ],
              specifiedTradeSettlementLineMonetarySummation:
                new TradeSettlementLineMonetarySummationType({
                  lineTotalAmount: minorToAmount(line.netAmountMinor, currency),
                }),
            }),
          }),
      ),
      applicableHeaderTradeAgreement: new HeaderTradeAgreementType({
        sellerTradeParty: party(invoice.seller),
        buyerTradeParty: party(invoice.buyer),
      }),
      applicableHeaderTradeDelivery: new HeaderTradeDeliveryType({
        actualDeliverySupplyChainEvent: new SupplyChainEventType({
          occurrenceDateTime: new DateTimeType({
            dateTimeString: invoiceDate(invoice.deliveryDate),
            format: '102',
          }),
        }),
      }),
      applicableHeaderTradeSettlement: new HeaderTradeSettlementType({
        invoiceCurrencyCode: new CurrencyCodeType({ value: currency }),
        paymentReference: new TextType({
          value: invoice.payment.reference ?? invoice.number,
        }),
        specifiedTradeSettlementPaymentMeans: [
          new TradeSettlementPaymentMeansType({
            typeCode: new PaymentMeansCodeType({ value: '58' }),
            payeePartyCreditorFinancialAccount:
              new CreditorFinancialAccountType({
                ibanID: new IDType({ value: invoice.payment.iban }),
              }),
            ...(invoice.payment.bic
              ? {
                  payeeSpecifiedCreditorFinancialInstitution:
                    new CreditorFinancialInstitutionType({
                      bicID: new IDType({ value: invoice.payment.bic }),
                    }),
                }
              : {}),
          }),
        ],
        applicableTradeTax: invoice.vatBreakdown.map((entry) =>
          vat(
            entry.vatCategory,
            entry.rateBasisPoints,
            entry.taxableAmountMinor,
            entry.taxAmountMinor,
            entry.exemptionReason,
          ),
        ),
        ...(invoice.payment.dueDate || invoice.payment.terms
          ? {
              specifiedTradePaymentTerms: [
                new TradePaymentTermsType({
                  ...(invoice.payment.terms
                    ? { description: new TextType({ value: invoice.payment.terms }) }
                    : {}),
                  ...(invoice.payment.dueDate
                    ? { dueDateDateTime: new DateTimeType({
                        dateTimeString: invoiceDate(invoice.payment.dueDate),
                        format: '102',
                      }) }
                    : {}),
                }),
              ],
            }
          : {}),
        specifiedTradeSettlementHeaderMonetarySummation:
          new TradeSettlementHeaderMonetarySummationType({
            lineTotalAmount: minorToAmount(invoice.netTotalMinor, currency),
            taxBasisTotalAmount: minorToAmount(invoice.netTotalMinor, currency),
            taxTotalAmount: [minorToAmount(invoice.taxTotalMinor, currency)],
            grandTotalAmount: minorToAmount(invoice.grossTotalMinor, currency),
            duePayableAmount: minorToAmount(invoice.grossTotalMinor, currency),
          }),
      }),
    }),
  })
}

export async function generateZugferdPdf(
  pdf: Uint8Array,
  invoice: VerifiedInvoice,
) {
  invoice = parseVerifiedInvoice(invoice)
  const sourcePdf = Uint8Array.from(pdf)
  await assertSourcePdfIdentity(sourcePdf, invoice)
  // CEN artefacts >= 1.3.16 omit BR-CO-25; the published EN text and
  // recipient profiles still require it. Check generated invoice semantics.
  if (paymentDeadlineRequired(invoice.grossTotalMinor, invoice.payment.dueDate, invoice.payment.terms))
    throw new ZugferdValidationError(['BR-CO-25: Bei positivem Zahlbetrag Fälligkeit oder Zahlungsbedingungen angeben.'])
  const xml = (await invoiceToXml(toFacturxInvoice(invoice))).toString()
  const validation = await validateZugferdXml(xml)
  if (!validation.valid) throw new ZugferdValidationError(validation.errors)
  const source = await PDFDocument.load(Buffer.from(sourcePdf))
  // facturx 0.6.x rejects valid source PDFs that already have a trailer ID.
  delete source.context.trailerInfo.ID
  return generate({
    pdf: Buffer.from(await source.save()),
    xml,
    flavor: 'facturx',
    level: 'en16931',
  })
}

export class ZugferdValidationError extends Error {
  constructor(readonly errors: Array<string>) {
    super(errors.join('\n'))
    this.name = 'ZugferdValidationError'
  }
}

export class ZugferdRepresentationError extends Error {
  constructor(kind: 'amount' | 'quantity') {
    super(
      kind === 'amount'
        ? 'Betrag kann nicht exakt im XML dargestellt werden. Bitte Rechnung prüfen.'
        : 'Menge oder Preiseinheit kann nicht exakt im XML dargestellt werden. Bitte Position prüfen.',
    )
    this.name = 'ZugferdRepresentationError'
  }
}

export async function createZugferdXml(invoice: VerifiedInvoice) {
  invoice = parseVerifiedInvoice(invoice)
  return (await invoiceToXml(toFacturxInvoice(invoice))).toString()
}

export async function validateZugferdXml(xml: string) {
  const result = await check({
    xml,
    flavor: 'facturx',
    level: 'en16931',
    schematron: true,
  })
  const errors = [...result.errors, ...(result.schematronErrors ?? [])].map(String)
  let deadlineMissing = false
  if (result.valid && result.schematronValid !== false) {
    const invoice = await xmlToInvoice(xml)
    const settlement = invoice.supplyChainTradeTransaction.applicableHeaderTradeSettlement
    const terms = settlement.specifiedTradePaymentTerms ?? []
    deadlineMissing = invoice.exchangedDocument.typeCode.value === '380' && paymentDeadlineRequired(
      settlement.specifiedTradeSettlementHeaderMonetarySummation.duePayableAmount.value,
      terms.find((item) => item.dueDateDateTime)?.dueDateDateTime?.dateTimeString,
      terms.find((item) => item.description?.value.trim())?.description?.value,
    )
    if (deadlineMissing) errors.push('BR-CO-25: Bei positivem Zahlbetrag Fälligkeit oder Zahlungsbedingungen angeben.')
  }
  return {
    valid: result.valid && result.schematronValid !== false && !deadlineMissing,
    profile: result.level,
    errors,
  }
}

export async function extractZugferdXml(pdf: Uint8Array) {
  return (await extract({ pdf: Buffer.from(pdf) })).xml
}
