import { describe, expect, it } from 'vitest'
import { isAmbiguousArticleCode, isArticleCode } from '../src/article-block'

describe('article code token whitespace', () => {
  it.each([
    [' \tAB \t. 012 - 009 \n CD42 ', true, false],
    [' \t12 . 34 \n AB42 ', false, true],
    ['  AB42 \t plain  ', false, false],
    [' \t \n ', false, false],
  ])('classifies %j', (text, valid, ambiguous) => {
    expect(isArticleCode(text)).toBe(valid)
    expect(isAmbiguousArticleCode(text)).toBe(ambiguous)
  })
})
