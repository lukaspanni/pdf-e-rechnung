import type { LineItemHeaderProfile } from './line-items'

export const defaultLineItemHeaderProfiles: ReadonlyArray<LineItemHeaderProfile> =
  [
    {
      id: 'english-standard',
      kind: 'quantity-price',
      headers: {
        description: ['description', 'item description', 'product', 'service'],
        quantity: ['quantity', 'qty', 'count'],
        unit: ['unit', 'uom'],
        unitPrice: ['unit price', 'price per unit', 'rate'],
        priceBasis: ['pe', 'price basis', 'price unit'],
        lineTotal: ['line total', 'amount', 'total'],
        vatRate: ['vat', 'vat rate', 'tax rate'],
        position: ['no', 'item no', 'position'],
      },
    },
    {
      id: 'german-standard',
      kind: 'quantity-price',
      headers: {
        description: ['beschreibung', 'bezeichnung', 'artikel', 'leistung'],
        quantity: ['menge', 'anzahl', 'stück', 'stk'],
        unit: ['einheit', 'einheiten'],
        unitPrice: [
          'e-preis',
          'einzelpreis',
          'preis je einheit',
          'preis pro einheit',
        ],
        lineTotal: [
          'g-preis',
          'gesamtpreis',
          'positionsbetrag',
          'positionssumme',
          'betrag',
          'gesamt',
        ],
        priceBasis: ['pe', 'preiseinheit'],
        vatRate: ['mwst', 'ust', 'mwst satz', 'ust satz', 'steuersatz'],
        position: ['pos', 'pos nr', 'position'],
      },
    },
    {
      id: 'compact-price',
      kind: 'line-total',
      headers: {
        description: [
          'description',
          'item description',
          'product',
          'service',
          'beschreibung',
          'bezeichnung',
          'artikel',
          'leistung',
        ],
        quantity: ['quantity', 'qty', 'menge', 'anzahl'],
        lineTotal: [
          'price',
          'preis',
          'amount',
          'betrag',
          'line total',
          'gesamt',
        ],
        vatRate: ['vat', 'mwst', 'ust', 'tax rate', 'steuersatz'],
        position: ['pos', 'pos nr', 'no', 'position'],
      },
    },
  ]
