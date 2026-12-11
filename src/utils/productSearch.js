const MAX_SEARCH_KEYWORD_LENGTH = 100
const MAX_PRODUCT_LIMIT = 100
const DEFAULT_PRODUCT_LIMIT = 100
const DEFAULT_SEARCH_LIMIT = 10
const MAX_PRODUCT_SKIP = 1000000

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const validateKeyword = (value, { required = false } = {}) => {
  if (value === undefined) {
    if (required) {
      throw new Error('Keyword is required')
    }
    return undefined
  }

  if (typeof value !== 'string') {
    throw new Error('Keyword must be a string')
  }

  if (value.length > MAX_SEARCH_KEYWORD_LENGTH) {
    throw new Error(`Keyword must be at most ${MAX_SEARCH_KEYWORD_LENGTH} characters`)
  }

  if (!value.trim()) {
    if (required) {
      throw new Error('Keyword is required')
    }
    return undefined
  }

  return value
}

const parseInteger = (value, name, defaultValue) => {
  if (value === undefined) {
    return defaultValue
  }

  let parsed
  if (typeof value === 'number') {
    parsed = value
  } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    parsed = Number(value)
  } else {
    throw new Error(`${name} must be an integer`)
  }

  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    throw new Error(`${name} must be an integer`)
  }

  return parsed
}

const parseLimit = (value, defaultValue) => {
  let parsed
  if (value === undefined) {
    parsed = defaultValue
  } else if (typeof value === 'number') {
    parsed = value
  } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    parsed = Number(value)
    if (parsed === Infinity && !value.startsWith('-')) {
      return MAX_PRODUCT_LIMIT
    }
  } else {
    throw new Error('limit must be an integer')
  }

  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    throw new Error('limit must be an integer')
  }

  if (parsed <= 0) {
    throw new Error('limit must be a positive integer')
  }

  return Math.min(parsed, MAX_PRODUCT_LIMIT)
}

const parsePage = (value, defaultValue = 0) => {
  const parsed = parseInteger(value, 'page', defaultValue)

  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('page must be a non-negative safe integer')
  }

  return parsed
}

const parsePagination = (pageValue, limitValue, defaultLimit) => {
  const page = parsePage(pageValue)
  const limit = parseLimit(limitValue, defaultLimit)
  const skip = page * limit

  if (!Number.isSafeInteger(skip) || skip > MAX_PRODUCT_SKIP) {
    throw new Error(`page offset must not exceed ${MAX_PRODUCT_SKIP}`)
  }

  return { page, limit, skip }
}

module.exports = {
  DEFAULT_PRODUCT_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  MAX_PRODUCT_LIMIT,
  MAX_PRODUCT_SKIP,
  MAX_SEARCH_KEYWORD_LENGTH,
  escapeRegex,
  parsePagination,
  validateKeyword
}
