import type { DocumentTextItem } from '@app/pdf-core'

export const item = (
  id: string,
  text: string,
  x: number,
  y: number,
  width = 25,
): DocumentTextItem => ({ id, text, boundingBox: { x, y, width, height: 10 } })

export const header = (page: number, y = 700) => [
  item(`${page}:hpos`, 'Pos', 20, y),
  item(`${page}:hqty`, 'Menge', 90, y, 30),
  item(`${page}:harticle`, 'Artikel', 160, y, 35),
  item(`${page}:hbasis`, 'PE', 330, y),
  item(`${page}:hprice`, 'E-Preis', 390, y, 30),
  item(`${page}:htotal`, 'G-Preis', 470, y, 30),
]

export const anchor = (
  page: number,
  suffix: string,
  position: string,
  article: string,
  y: number,
) => [
  item(`${page}:${suffix}pos`, position, 20, y),
  item(`${page}:${suffix}qty`, '3 Stk', 90, y, 30),
  item(`${page}:${suffix}article`, article, 160, y, 100),
  item(`${page}:${suffix}basis`, '100', 330, y),
  item(`${page}:${suffix}price`, '1,00', 390, y),
  item(`${page}:${suffix}total`, '0,03', 470, y),
]

export const legacyHeader = () => [
  item('hp', 'Pos', 20, 700),
  item('hq', 'Menge', 90, 700, 30),
  item('hd', 'Artikel', 160, 700, 35),
  item('hu', 'Einzelpreis', 330, 700, 50),
  item('ht', 'Betrag', 430, 700, 40),
]

export const legacyAnchor = (
  suffix: string,
  position: string,
  article: string,
  y: number,
) => [
  item(`p${suffix}`, position, 20, y),
  item(`q${suffix}`, '1', 90, y),
  item(`a${suffix}`, article, 160, y, 100),
  item(`u${suffix}`, '5,00', 330, y),
  item(`t${suffix}`, '5,00', 430, y),
]
