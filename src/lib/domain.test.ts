import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS, addBusinessDays, frenchHolidays, itemMargin, itemMarginPct, offlinePriceHint,
  saleFees, saleNet, saleProfit, shipDeadline, thresholdPercent, urssafDue, type Item, type Sale,
} from './domain';

const sale = (patch: Partial<Sale>): Sale => ({
  id: 's', itemId: 'i', itemTitle: 'Veste', itemRef: 'MS-0001', date: '2026-04-30', platform: 'vinted',
  price: 40, buyPrice: 10, shippingCost: 0, fees: 0, clientId: '', status: 'a_envoyer', handover: false, tracking: '', note: '',
  ...patch,
});

describe('délai d\'envoi de 5 jours ouvrés', () => {
  it('compte 5 jours par défaut, hors week-end', () => {
    expect(DEFAULT_SETTINGS.shipDays).toBe(5);
    expect(addBusinessDays('2026-03-02', 1)).toBe('2026-03-03');
    expect(addBusinessDays('2026-03-06', 1)).toBe('2026-03-09');
    expect(shipDeadline({ ...DEFAULT_SETTINGS, shipDays: 5 }, sale({ date: '2026-03-02' }))).toBe('2026-03-09');
  });

  it('saute les jours fériés français', () => {
    const feries = frenchHolidays(2026);
    for (const day of ['2026-01-01', '2026-04-06', '2026-05-01', '2026-05-08', '2026-05-14', '2026-05-25', '2026-07-14', '2026-08-15', '2026-11-01', '2026-11-11', '2026-12-25']) {
      expect(feries.has(day)).toBe(true);
    }
    // Jeudi 30 avril 2026 : 1er mai férié, week-end, 8 mai férié → lundi 11 mai.
    expect(shipDeadline(DEFAULT_SETTINGS, sale({ date: '2026-04-30' }))).toBe('2026-05-11');
    expect(addBusinessDays('2026-05-13', 1)).toBe('2026-05-15');
  });
});

describe('cotisations et seuil micro-entreprise', () => {
  it('applique 12,3 % d\'URSSAF, plus 1 % si le versement libératoire est actif', () => {
    expect(DEFAULT_SETTINGS.urssafRate).toBe(12.3);
    expect(DEFAULT_SETTINGS.vlRate).toBe(1);
    expect(urssafDue(10_000)).toBe(1230);
    expect(urssafDue(203_100)).toBeCloseTo(24_981.3, 5);
    expect(urssafDue(10_000, { ...DEFAULT_SETTINGS, vl: true })).toBe(1330);
    expect(urssafDue(200, { urssafRate: 12.3, vlRate: 1, vl: false })).toBe(24.6);
  });

  it('suit le plafond de 203 100 € sans dépasser 100 %', () => {
    expect(DEFAULT_SETTINGS.caThreshold).toBe(203_100);
    expect(thresholdPercent(0)).toBe(0);
    expect(thresholdPercent(101_550)).toBeCloseTo(50, 5);
    expect(thresholdPercent(203_100)).toBe(100);
    expect(thresholdPercent(300_000)).toBe(100);
  });
});

describe('marges', () => {
  it('calcule la marge article, le net et le bénéfice d\'une vente', () => {
    const item = { price: 40, buyPrice: 10 } as Item;
    expect(itemMargin(item)).toBe(30);
    expect(itemMarginPct(item)).toBe(75);
    expect(itemMarginPct({ price: 0, buyPrice: 10 } as Item)).toBe(0);
    const vendu = sale({ price: 40, fees: 5, shippingCost: 3, buyPrice: 12 });
    expect(saleNet(vendu)).toBe(32);
    expect(saleProfit(vendu)).toBe(20);
    const fees = { ...DEFAULT_SETTINGS, fees: { ...DEFAULT_SETTINGS.fees, vinted: { pct: 10, fixed: 1 } } };
    expect(saleFees(fees, 'vinted', 50)).toBe(6);
    expect(saleFees(DEFAULT_SETTINGS, 'inconnu', 50)).toBe(0);
  });

  it('respecte la marge minimale dans le repère de prix hors-ligne', () => {
    expect(offlinePriceHint({ buyPrice: 0 }, DEFAULT_SETTINGS)).toBeNull();
    const settings = { ...DEFAULT_SETTINGS, minMarginPct: 30, roundTo: 1 };
    expect(offlinePriceHint({ buyPrice: 10, condition: 'Bon état' }, settings)).toEqual({ price: 18, low: 14, high: 23 });
    const pieces = offlinePriceHint({ buyPrice: 10, condition: 'Pour pièces' }, settings);
    expect(pieces?.price).toBe(14);
    expect(pieces!.price).toBeGreaterThanOrEqual(10);
  });
});
